/**
 * Tanjo Foods – the whole site (shop, admin, API) as one Express app.
 *
 * Works at any address, because every page uses relative links:
 *   - standalone:  node server.js                      -> http://localhost:4100/
 *   - embedded in the Thanjai API (Express 4):
 *         app.use("/tanjo", require("./tanjofoods/api/app"));   -> https://pm.thanjaicaterers.com/v1/tanjo/
 *
 * It uses its OWN database (TANJO_DB_* settings, default "Tanjofoods") – never the restaurant database.
 * If that database is unreachable only /tanjo pages fail; the host app keeps running.
 */
const path = require("path");
const express = require("express");
const cfg = require("./config");
const { router: store, stripeWebhook } = require("./routes/store");
const admin = require("./routes/admin");
const images = require("./lib/images");
const { applyDuePrices } = require("./lib/prices");
const infoPage = require("./lib/info-page");
const { pool } = require("./db");

const app = express();
const SITE = path.join(__dirname, "..");          // the Tanjofoods folder (index.html, assets, data ...)

app.disable("x-powered-by");
app.set("trust proxy", true);

// "/v1/tanjo" -> "/v1/tanjo/" so the pages' relative links resolve inside this app
app.use((req, res, next) => {
  const [p, q] = req.originalUrl.split("?");
  if (req.path === "/" && !p.endsWith("/") && (req.method === "GET" || req.method === "HEAD"))
    return res.redirect(301, p + "/" + (q ? "?" + q : ""));
  next();
});

// Stripe webhook needs the untouched body for its signature check, so it comes before the JSON parser.
// (Embedded in the Thanjai API the host app parses JSON first, so it registers this same handler itself – see app.stripeWebhook.)
app.post("/api/payments/stripe/webhook", express.raw({ type: "*/*", limit: "1mb" }), stripeWebhook);
app.use(express.json({ limit: "100kb" }));

// ---- API ----
app.use("/api/admin", admin);
app.use("/api", store);
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));

// ---- Website: only the public files (never api/, database/, tools/, templates/) ----
const opts = { maxAge: "1h", index: false };
// scripts & styles: browsers must re-check every time (cheap 304 via ETag), so a new release is picked up at once
app.use("/assets", express.static(path.join(SITE, "assets"), { index: false, maxAge: 0,
  setHeaders: (res, file) => { if (!/\.(js|css)$/.test(file)) res.setHeader("Cache-Control", "public, max-age=3600"); } }));
app.use("/data", express.static(path.join(SITE, "data"), { ...opts, maxAge: 0 }));
app.use("/product-images", express.static(images.DIR, { index: false, maxAge: 0, dotfiles: "deny" }));
for (const f of ["index.html", "mock-pay.html", "admin.html"]) app.get("/" + f, (req, res) => res.sendFile(path.join(SITE, f)));
app.get("/", (req, res) => res.sendFile(path.join(SITE, "index.html")));

// ---- Product information page (QR code on the packet): /p/<SKU> ----
app.get("/p/:sku", async (req, res, next) => {
  try {
    const sku = String(req.params.sku).trim().toUpperCase();
    const lang = infoPage.pickLang(req);
    res.set("Cache-Control", "no-cache").set("Content-Language", lang).vary("Accept-Language");
    const [[p]] = await pool.query("SELECT * FROM products WHERE sku = ?", [sku]);
    if (!p) return res.status(404).type("html").send(infoPage.notFound({ lang, shopHref: "../", sku }));
    const [[img]] = await pool.query("SELECT file_name FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, sort_order, image_id LIMIT 1", [p.product_id]);
    const [rows] = await pool.query("SELECT setting_key, setting_value FROM settings WHERE setting_key LIKE 'info\\_%'");
    const settings = Object.fromEntries(rows.map(r => [r.setting_key, r.setting_value]));
    if (req.method === "GET" && !/bot|crawl|spider|preview|facebookexternalhit|whatsapp/i.test(req.get("user-agent") || ""))
      pool.query("UPDATE products SET info_views = info_views + 1, info_last_view = NOW() WHERE product_id = ?", [p.product_id]).catch(() => {});
    res.type("html").send(infoPage.render({ p, lang, settings, shopHref: "../", selfHref: encodeURIComponent(p.sku),
      image: img ? "../" + String(img.file_name).replace(/^\/+/, "") : "" }));
  } catch (e) { next(e); }
});
app.use((req, res) => res.status(404).send("Not found"));

// ---- errors (kept inside this app – never handed to the host app) ----
app.use((err, req, res, next) => {
  const status = err.status || (err.type === "entity.parse.failed" ? 400 : 500);
  if (status >= 500) console.error("[tanjo error]", req.method, req.originalUrl, err && (err.stack || err.message));
  res.status(status).json({ error: status >= 500 ? "Something went wrong – please try again." : err.message });
});

/* Background jobs: photo-folder scan and scheduled prices. Started once, failures only logged. */
let started = false;
app.startBackground = function () {
  if (started) return; started = true;
  const run = () => {
    images.scan().then(s => console.info(`[tanjo] ${s.matched} photo(s) in ${s.folder}`)).catch(e => console.error("[tanjo] photo scan:", e.message));
    applyDuePrices(true).catch(e => console.error("[tanjo] prices:", e.message));
  };
  setTimeout(run, 3000);
  setInterval(() => applyDuePrices(true).catch(() => {}), 5 * 60_000).unref();
};
if (!cfg.standalone) app.startBackground();

app.stripeWebhook = stripeWebhook;
module.exports = app;
