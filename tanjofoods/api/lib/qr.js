// Permanent QR codes for the packet: a plain link (no tracking service, nothing that expires).
const qrcode = require("./vendor/qrcode-generator");
const conf = require("../config");

/** Public address of a product's information page, e.g. https://tanjofoods.com/p/TF-FZ-003 */
function infoUrl(sku) {
  const base = conf.publicUrl().replace(/\/+$/, "");
  if (!base) { const e = new Error("PUBLIC_URL is not set on the server, so the QR link cannot be made."); e.status = 400; throw e; }
  return `${base}/p/${encodeURIComponent(sku)}`;
}

/** Print-ready SVG (vector – any size, sharp). Error correction Q = still reads with ~25 % of the code damaged. */
function svg(text, { margin = 4, label = "" } = {}) {
  const q = qrcode(0, "Q");
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount(), size = n + margin * 2;
  let d = "";
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!q.isDark(y, x)) { x++; continue; }
      let w = 1; while (x + w < n && q.isDark(y, x + w)) w++;
      d += `M${x + margin} ${y + margin}h${w}v1h-${w}z`;
      x += w;
    }
  }
  const lh = label ? 3 : 0;   // optional caption under the code (SKU), in module units
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size + lh}" width="${(size) * 10}" height="${(size + lh) * 10}" shape-rendering="crispEdges">
<title>${esc(text)}</title>
<rect width="${size}" height="${size + lh}" fill="#fff"/>
<path d="${d}" fill="#000"/>${label ? `
<text x="${size / 2}" y="${size + 1.2}" font-family="Arial, Helvetica, sans-serif" font-size="2" text-anchor="middle" fill="#000">${esc(label)}</text>` : ""}
</svg>`;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

module.exports = { infoUrl, svg };
