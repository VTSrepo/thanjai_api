// Holiday Packages: website, admin page and API as one Express app, mounted by app.js at /v1/holiday.
const path = require("path");
const express = require("express");
const { requireAuth } = require("../common/auth");
const { holidayModule: m } = require("../lib/modules/holiday_module");
const cors = require("cors");
const { siteUrl, pageUrl } = require("../lib/modules/holiday_mail");

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => { // "/v1/holiday" -> "/v1/holiday/" so the pages' relative links work
  const [p, q] = req.originalUrl.split("?");
  if (req.path === "/" && !p.endsWith("/")) return res.redirect(302, `${p}/${q ? `?${q}` : ""}`);
  next();
});

const run = (fn) => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const r = await fn(req);
    res.status(r.status || 200).json(r);
  } catch (e) {
    console.error(`[holiday] ${req.method} ${req.path}:`, e.message);
    res.status(500).json({ status: 500, message: (req.body || {}).lang === "fr" ? "Une erreur s’est produite de notre côté. Veuillez réessayer." : "Something went wrong on our side. Please try again." });
  }
};

// a simple brake on scripts: 12 order attempts per address in 10 minutes
const hits = new Map();
const brake = (req, res, next) => {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() || req.socket.remoteAddress;
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 600000);
  if (recent.length >= 12) return res.status(429).json({ status: 429, message: (req.body || {}).lang === "fr" ? "Trop de tentatives. Veuillez attendre 10 minutes ou nous appeler." : "Too many attempts. Please wait 10 minutes or call us." });
  hits.set(ip, [...recent, now]);
  next();
};

// ---- customers ----
// the page may live on another website (HOLIDAY_PAGE_URL): only that site, with or without www, may use these addresses
const pageHosts = () => { try { const h = new URL(pageUrl()).host.replace(/^www\./, ""); return [h, `www.${h}`]; } catch (e) { return []; } };
const allowPage = cors({ origin: (origin, cb) => { let h = ""; try { h = new URL(origin).host; } catch (e) { /* no origin */ } cb(null, pageHosts().includes(h)); }, methods: ["GET", "POST"], maxAge: 3600 });
app.use(["/api/info", "/api/order"], allowPage);
// where the customer lands after paying
const back = (qs) => (pageUrl() ? `${pageUrl()}/${qs}` : `../../${qs}`);
app.get("/api/info", run(() => m.info()));
app.post("/api/order", brake, run((req) => m.placeOrder(req.body || {}, siteUrl())));
app.get("/api/order/:no", run((req) => m.orderForCustomer(req.params.no, req.query.t)));
app.get("/api/pay/return", async (req, res) => {
  try { res.redirect(303, back(await m.payReturn(req.query))); } catch (e) {
    console.error("[holiday] payment return:", e.message);
    res.redirect(303, back(`?order=${encodeURIComponent(req.query.order || "")}&t=${encodeURIComponent(req.query.t || "")}`));
  }
});

// ---- staff (same logins as the staff app; screens HOL_ORDERS / HOL_SETUP in Role Master) ----
const staff = (method, url, roles, fn) => app[method](`/api/admin${url}`, requireAuth(roles), run(fn));
staff("get", "/orders", ["HOL_ORDERS"], (req) => m.orders(req.user.org_id));
staff("post", "/order", ["HOL_ORDERS:E"], (req) => m.updateOrder(req.user, req.body || {}));
staff("post", "/resend", ["HOL_ORDERS:E"], (req) => m.resend(req.user, req.body || {}));
staff("get", "/stats", ["HOL_ORDERS"], (req) => m.visitors(req.user.org_id, req.query));
staff("get", "/setup", ["HOL_SETUP"], (req) => m.setup(req.user.org_id));
staff("post", "/settings", ["HOL_SETUP:E"], (req) => m.saveSettings(req.user, req.body || {}));
staff("post", "/package", ["HOL_SETUP:E"], (req) => m.savePackage(req.user, req.body || {}));
staff("post", "/addon", ["HOL_SETUP:E"], (req) => m.saveAddon(req.user, req.body || {}));
staff("post", "/dish", ["HOL_SETUP:E"], (req) => m.saveDish(req.user, req.body || {}));
app.use("/api", (req, res) => res.status(404).json({ status: 404, message: "Not found" }));

// ---- pages ----
app.use("/assets", express.static(path.join(__dirname, "assets"), { index: false, setHeaders: (res, f) => res.setHeader("Cache-Control", /\.woff2$/.test(f) ? "public, max-age=2592000" : "no-cache") }));
const page = (url, file) => app.get(url, (req, res) => { res.set("Referrer-Policy", "no-referrer"); res.sendFile(path.join(__dirname, file)); });
app.get("/", (req, res, next) => (pageUrl() ? res.redirect(302, `${pageUrl()}/${req.originalUrl.includes("?") ? `?${req.originalUrl.split("?")[1]}` : ""}`) : next()));
page("/", "index.html");
page(["/admin", "/admin.html"], "admin.html");
page("/test-pay.html", "test-pay.html");
app.use((req, res) => res.redirect(302, `${req.baseUrl}/`));

app.webhook = async (req, res) => {
  try { res.json(await m.webhook(req.body, req.headers["stripe-signature"])); } catch (e) {
    console.error("[holiday] webhook rejected:", e.message);
    res.status(400).json({ message: "Webhook error" });
  }
};
m.startBackground();
module.exports = app;
