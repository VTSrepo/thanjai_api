// Visitor counts for Thanjai websites, mounted by app.js at /v1/track. The counter itself is stats.js (see its first lines).
// Privacy: no cookies and no stored IP address. A visitor is a code made from IP + browser + a random value that is thrown away after the day.
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const moment = require("moment-timezone");
const BaseDao = require("../lib/dao/base_dao");

const TZ = process.env.INVOICE_TZ || "America/Toronto";
const SITES = { holiday: "Holiday Packages" }; // add a site here, then its line of script on the page
const EVENTS = ["visit", "choose", "add", "pay"];
const HOSTS = (process.env.STATS_HOSTS || "thanjaicaterers.com,thanjaigroup.com,tanjofoods.com").split(",").map((h) => h.trim()).filter(Boolean);
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|whatsapp\/|curl|wget|python|monitor/i;

const clean = (v, max) => String(v === null || v === undefined ? "" : v).replace(/[^\w.-]/g, "").slice(0, max);
const hostOk = (h) => HOSTS.some((x) => h === x || h.endsWith(`.${x}`));
const device = (ua) => (/ipad|tablet|(android(?!.*mobile))/i.test(ua) ? "T" : /mobi|iphone|android/i.test(ua) ? "P" : "C");
const sourceOf = (b, ua) => {
  const src = clean(b.src, 30).toLowerCase(); if (src) return src;
  const from = String(b.from || "").toLowerCase();
  const known = [[/facebook|fb\.|messenger/, "facebook"], [/instagram/, "instagram"], [/google/, "google"], [/bing/, "bing"], [/whatsapp|wa\.me/, "whatsapp"], [/youtu/, "youtube"], [/stripe/, "direct"]].find(([re]) => re.test(from));
  if (known) return known[1];
  if (/instagram/i.test(ua)) return "instagram"; if (/fban|fbav/i.test(ua)) return "facebook";
  if (from.startsWith("same:") || hostOk(from)) return "thanjai-website";
  return clean(from.replace(/^www\./, ""), 40) || "direct";
};

class Stats extends BaseDao {
  async _with(fn) { const conn = await this.getWriteConnection(); try { return await fn(conn); } finally { await this.releaseWriteConnection(conn); } }

  async _salt(conn, day) {
    if (this.salt && this.salt.day === day) return this.salt.value;
    await conn.query("INSERT IGNORE INTO web_salt SET ?", [{ day, salt: crypto.randomBytes(16).toString("hex") }]);
    await conn.query("DELETE FROM web_salt WHERE day < ?", [day]);
    const [row] = await conn.query("SELECT salt FROM web_salt WHERE day = ?", [day]);
    this.salt = { day, value: row.salt }; return row.salt;
  }

  async save(b, ip, ua) {
    const now = moment.tz(TZ); const day = now.format("YYYY-MM-DD");
    await this._with(async (conn) => {
      const visitor = crypto.createHash("sha256").update(`${await this._salt(conn, day)}|${ip}|${ua}`).digest("hex").slice(0, 16);
      await conn.query("INSERT INTO web_event SET ?", [{ site: b.site, event: b.event, detail: clean(b.detail, 40), day, hour: now.hour(), visitor, lang: String(b.lang || "").toLowerCase().startsWith("fr") ? "fr" : "en", device: device(ua), source: sourceOf(b, ua) }]);
    });
  }

  /** Numbers for a site's admin. Steps count visitors, not clicks. */
  async report(site, from, to) {
    return this._with(async (conn) => {
      const w = "FROM web_event WHERE site = ? AND day BETWEEN ? AND ?"; const p = [site, from, to];
      const who = (e) => `COUNT(DISTINCT CASE WHEN event = '${e}' THEN visitor END)`;
      const days = await conn.query(`SELECT DATE_FORMAT(day, '%Y-%m-%d') AS d, SUM(event = 'visit') AS visits, ${who("visit")} AS visitors, ${who("choose")} AS choose, ${who("add")} AS added, ${who("pay")} AS pay ${w} GROUP BY day ORDER BY day DESC`, p);
      const by = async (col, event) => (await conn.query(`SELECT ${col} AS k, COUNT(DISTINCT day, visitor) AS n ${w} AND event = ? GROUP BY ${col} ORDER BY n DESC LIMIT 20`, [...p, event])).map((r) => ({ k: r.k, n: Number(r.n) }));
      const [first] = await conn.query("SELECT DATE_FORMAT(MIN(day), '%Y-%m-%d') AS d FROM web_event WHERE site = ?", [site]);
      return { since: first.d, days: days.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "d" ? v : Number(v)]))), device: await by("device", "visit"), lang: await by("lang", "visit"), source: await by("source", "visit"), detail: await by("detail", "choose") };
    });
  }
}
const stats = new Stats();

const app = express();
app.disable("x-powered-by");
const hits = new Map(); // at most 200 counts per address in an hour
const tooMany = (ip) => { const h = Math.floor(Date.now() / 3600000); if (hits.h !== h || hits.size > 20000) { hits.clear(); hits.h = h; } const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); return n > 200; };
app.get("/stats.js", (req, res) => { res.set("Cache-Control", "no-cache"); res.set("Cross-Origin-Resource-Policy", "cross-origin"); res.sendFile(path.join(__dirname, "stats.js")); });
app.post("/", express.text({ type: "*/*", limit: "2kb" }), (req, res) => {
  res.status(204).end(); // the page never waits for the counter
  try {
    const b = JSON.parse(req.body); const ua = String(req.headers["user-agent"] || "");
    let origin = ""; try { origin = new URL(req.headers.origin).host; } catch (e) { return; }
    if (!Object.prototype.hasOwnProperty.call(SITES, b.site) || !EVENTS.includes(b.event) || !(hostOk(origin) || origin === req.headers.host) || !ua || BOT.test(ua)) return;
    const ip = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() || String(req.headers["x-real-ip"] || "") || req.socket.remoteAddress;
    const shared = /^(::1|::ffff:127\.|127\.)/.test(ip); // the web server in front did not pass the visitor's address on: then no limit per address
    if (shared || !tooMany(ip)) stats.save(b, ip, ua).catch((e) => console.error("[stats]", e.message));
  } catch (e) { /* not a count */ }
});
app.use((err, req, res, next) => { if (!res.headersSent) res.status(400).end(); }); // eslint-disable-line no-unused-vars
app.use((req, res) => res.status(404).end());
module.exports = { app, stats };
