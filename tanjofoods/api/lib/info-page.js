/**
 * Product information page – what a customer sees after scanning the QR code on the packet.
 *   <shop>/p/<SKU>            language from the phone's settings (French first if the phone is French)
 *   <shop>/p/<SKU>?lang=fr    / ?lang=en  -> switch
 * Server-rendered (fast on phones, works without JavaScript). Shown for every product status, because
 * packets stay in kitchens long after a product is no longer sold.
 */
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = s => esc(s).replace(/\r?\n/g, "<br>");

const T = {
  en: { ingredients: "Ingredients", contains: "Contains", may: "May contain", heating: "How to prepare", storage: "Storage",
        frozen: "Keep frozen", chilled: "Keep refrigerated", ambient: "Store in a cool, dry place", barcode: "UPC",
        order: "Order online", made: "Manufactured by", contact: "Questions?", notfound: "Product not found",
        nf_text: "We couldn't find this product. Please check the code on the packet, or visit our shop.", shop: "Visit the shop",
        NO_PRESERVATIVES: "No preservatives", NO_ARTIFICIAL: "No artificial flavours or colours", HALAL: "Halal",
        noFr: "", noEn: "(English text not available)", spicy: "Spicy", other: "Français", otherLang: "fr" },
  fr: { ingredients: "Ingrédients", contains: "Contient", may: "Peut contenir", heating: "Préparation", storage: "Conservation",
        frozen: "Garder congelé", chilled: "Garder au réfrigérateur", ambient: "Conserver dans un endroit frais et sec", barcode: "CUP",
        order: "Commander en ligne", made: "Fabriqué par", contact: "Questions ?", notfound: "Produit introuvable",
        nf_text: "Nous n'avons pas trouvé ce produit. Vérifiez le code sur l'emballage ou visitez notre boutique.", shop: "Visiter la boutique",
        NO_PRESERVATIVES: "Sans agent de conservation", NO_ARTIFICIAL: "Sans arômes ni colorants artificiels", HALAL: "Halal",
        noFr: "(texte français à venir)", noEn: "", spicy: "Épicé", other: "English", otherLang: "en" },
};
const DIET_FR = { vegetarian: "Végétarien", vegan: "Végétalien", "gluten-free": "Sans gluten", "gluten free": "Sans gluten", halal: "Halal", spicy: "Épicé" };

/** Choose the language: ?lang=, else the phone's preferred language (fr / en), else English. */
function pickLang(req) {
  const q = String(req.query.lang || "").toLowerCase();
  if (q === "fr" || q === "en") return q;
  for (const part of String(req.headers["accept-language"] || "").split(",")) {
    const l = part.trim().slice(0, 2).toLowerCase();
    if (l === "fr" || l === "en") return l;
  }
  return "en";
}

// "Contains Milk" / "May contain peanuts" -> just the list, the page adds its own label
const stripLead = (s, re) => String(s || "").replace(re, "").replace(/^[\s:,-]+/, "").trim();

function page(lang, title, body, desc = "") {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Tanjo Foods</title>
${desc ? `<meta name="description" content="${esc(desc)}">` : ""}<meta name="robots" content="index,follow">
<style>
:root{--green:#123d2b;--green-soft:#e7efe9;--red:#c4161c;--saffron:#f3a530;--saffron-soft:#fdf0d9;--ink:#1f1a17;--muted:#6b625b;--line:#e8e1d6;--cream:#fbf7f0}
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:var(--cream);line-height:1.55}
header{background:var(--green);color:#fff;padding:14px 18px;display:flex;align-items:center;justify-content:space-between}
.logo{font-family:Georgia,"Times New Roman",serif;font-weight:700;font-size:24px;color:#fff;text-decoration:none;line-height:1}
.logo small{display:block;font:600 10px/1.4 Inter,system-ui,sans-serif;letter-spacing:.3em;opacity:.8}
.lang{color:#fff;border:1px solid rgba(255,255,255,.5);border-radius:99px;padding:6px 14px;font-size:14px;font-weight:600;text-decoration:none}
main{max-width:640px;margin:0 auto;padding:18px 16px 40px}
.hero{background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 1px 2px rgba(31,26,23,.06),0 8px 24px rgba(31,26,23,.08)}
.hero img{width:100%;aspect-ratio:4/3;object-fit:cover;display:block;background:var(--saffron-soft)}
.hero .in{padding:16px 18px 18px}
h1{font-family:Georgia,"Times New Roman",serif;font-size:28px;line-height:1.15;margin:0 0 2px}
.sub{color:var(--muted);margin:0 0 10px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0;padding:0;list-style:none}
.chips li{background:var(--green-soft);color:var(--green);border-radius:99px;padding:4px 11px;font-size:13px;font-weight:600}
.chips li.w{background:var(--saffron-soft);color:#7a4b06}
section{background:#fff;border-radius:16px;padding:16px 18px;margin-top:14px;border:1px solid var(--line)}
h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--green);margin:0 0 8px}
section p{margin:0}
.allergen{margin-top:10px;padding:10px 12px;border-radius:12px;background:#fdeaea;color:#7c0d11;font-weight:600}
.allergen.may{background:var(--saffron-soft);color:#7a4b06;font-weight:500}
.btn{display:block;text-align:center;background:var(--red);color:#fff;text-decoration:none;font-weight:700;border-radius:99px;padding:14px;margin-top:18px}
footer{color:var(--muted);font-size:13px;text-align:center;padding:4px 16px 30px;max-width:640px;margin:0 auto}
.small{font-size:12px;color:var(--muted)}
</style></head><body>${body}</body></html>`;
}

function render({ p, image, settings, lang, shopHref, selfHref }) {
  const t = T[lang], fr = lang === "fr", sep = fr ? " : " : ": ";
  const pick = (en, frv) => (fr ? (frv || (en ? en : "")) : (en || frv || ""));
  const name = pick(p.name_en, p.name_fr), other = fr ? p.name_en : p.name_fr;
  const desc = pick(p.short_desc_en, p.short_desc_fr);
  const ingr = fr ? (p.ingredients_fr || p.ingredients_en) : (p.ingredients_en || p.ingredients_fr);
  const heat = fr ? (p.heating_instructions_fr || p.heating_instructions) : (p.heating_instructions || p.heating_instructions_fr);
  const heatFallback = fr && !p.heating_instructions_fr && p.heating_instructions;
  const store = fr ? (p.storage_instructions_fr || p.storage_instructions_en) : (p.storage_instructions_en || p.storage_instructions_fr);
  const contains = stripLead(p.allergens, /^(contains|contient)\b/i);
  const may = stripLead(p.may_contain, /^(may contain|peut contenir)\b/i);

  const chips = [];
  for (const c of String(p.label_claims || "").split(",").map(s => s.trim()).filter(Boolean)) if (t[c]) chips.push(`<li>${esc(t[c])}</li>`);
  for (const d of String(p.dietary_tags || "").split(",").map(s => s.trim()).filter(Boolean)) {
    if (/gluten/i.test(d) && contains && /wheat|blé|gluten/i.test(contains)) continue;   // never show a claim the allergens contradict
    chips.push(`<li>${esc(fr ? (DIET_FR[d.toLowerCase()] || d) : d)}</li>`);
  }
  if (p.spice_level >= 2) chips.push(`<li class="w">🌶 ${esc(t.spicy)}</li>`);
  const storageType = { FROZEN: t.frozen, CHILLED: t.chilled, AMBIENT: t.ambient }[p.storage_type];

  const body = `
<header><a class="logo" href="${esc(shopHref)}">Tanjo<small>FOODS</small></a>
  <a class="lang" href="${esc(selfHref)}?lang=${t.otherLang}" hreflang="${t.otherLang}">${t.other}</a></header>
<main>
  <div class="hero">${image ? `<img src="${esc(image)}" alt="${esc(name)}">` : ""}
    <div class="in"><h1>${esc(name)}</h1>
      ${other && other !== name ? `<p class="sub">${esc(other)}${p.regional_name ? " · " + esc(p.regional_name) : ""}</p>` : p.regional_name ? `<p class="sub">${esc(p.regional_name)}</p>` : ""}
      ${desc ? `<p>${esc(desc)}</p>` : ""}
      ${p.pack_size_label ? `<p class="small" style="margin-top:6px">${esc(p.pack_size_label)}</p>` : ""}
      ${chips.length ? `<ul class="chips">${chips.join("")}</ul>` : ""}</div></div>
  ${ingr || contains || may ? `<section><h2>${t.ingredients}</h2>${ingr ? `<p>${esc(ingr)}</p>` : ""}
    ${contains ? `<div class="allergen">${t.contains}${sep}${esc(contains)}</div>` : ""}
    ${may ? `<div class="allergen may">${t.may}${sep}${esc(may)}</div>` : ""}</section>` : ""}
  ${heat ? `<section><h2>${t.heating}</h2><p>${nl(heat)}</p>${heatFallback ? `<p class="small" style="margin-top:6px">${t.noFr}</p>` : ""}</section>` : ""}
  ${store || storageType ? `<section><h2>${t.storage}</h2><p>${esc(store || storageType)}</p></section>` : ""}
  <a class="btn" href="${esc(shopHref)}">${t.order}</a>
</main>
<footer>
  ${settings.info_manufacturer ? `<p><b>${t.made}</b><br>${esc(settings.info_manufacturer)}</p>` : ""}
  ${settings.info_contact ? `<p>${t.contact} ${esc(settings.info_contact)}</p>` : ""}
  ${p.upc_barcode ? `<p class="small">${t.barcode} ${esc(p.upc_barcode)} · ${esc(p.sku)}</p>` : `<p class="small">${esc(p.sku)}</p>`}
</footer>`;
  return page(lang, name, body, desc);
}

function notFound({ lang, shopHref, sku }) {
  const t = T[lang];
  return page(lang, t.notfound, `<header><a class="logo" href="${esc(shopHref)}">Tanjo<small>FOODS</small></a></header>
<main><section><h2>${t.notfound}</h2><p>${t.nf_text}</p><p class="small" style="margin-top:8px">${esc(sku)}</p></section>
<a class="btn" href="${esc(shopHref)}">${t.shop}</a></main>`);
}

module.exports = { render, notFound, pickLang };
