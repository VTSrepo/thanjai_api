// Holiday order messages: customer confirmation (English or French), restaurant notification (English), WhatsApp text.
const mailer = require('../../common/mailer');
const whatsapp = require('../../common/whatsapp');

const e = mailer.escapeHtml;
/** Holiday Packages' own mailbox (HOLIDAY_SMTP_*); null = the shared SMTP_* mailbox of reservations and meals */
const account = () => {
  const user = (process.env.HOLIDAY_SMTP_USER || '').trim(); const pass = (process.env.HOLIDAY_SMTP_PASS || '').replace(/\s/g, ''); // Google shows app passwords with spaces
  if (!user || !pass) return null;
  return { host: process.env.HOLIDAY_SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.HOLIDAY_SMTP_PORT) || 465, user, pass, from: process.env.HOLIDAY_MAIL_FROM || `Thanjai Caterers <${user}>` };
};
const ready = () => !!account() || mailer.configured();
// Intl, not moment locales: loading a moment locale would change the language of the whole application
const cad = (n, lang = 'en') => (lang === 'fr' ? `${Number(n || 0).toFixed(2).replace('.', ',')}\u00a0$` : `$${Number(n || 0).toFixed(2)}`);
const day = (d, lang = 'en') => new Date(`${d}T00:00:00Z`).toLocaleDateString(lang === 'fr' ? 'fr-CA' : 'en-CA', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const clock = (t, lang = 'en') => { const [h, m] = t.split(':'); return lang === 'fr' ? `${Number(h)}\u00a0h${m === '00' ? '' : `\u00a0${m}`}` : `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`; };

const EN = {
  V: 'Vegetarian', N: 'Non-Vegetarian', serves: (n, q) => (n ? `Serves ${String(n).replace(/\s*[–-]\s*/, ' to ')} people${q > 1 ? ' each' : ''}` : ''), included: 'Included', off: (p) => (p ? `${p}% holiday offer` : 'Special Holiday Offer'), gst: 'GST', qst: 'QST', total: 'Total paid (CAD)', topups: 'Top-ups',
  no: 'Order number', pickup: 'Pickup', where: 'Pickup address', party: 'Party', requests: 'Special requests', none: 'None', payment: 'Payment', colon: ':',
  paid: (o) => (o.card_last4 ? `Paid by ${o.card_brand || 'card'} ending ${o.card_last4}` : 'Paid'), mock: 'TEST ORDER, no card was charged', test: ' (Stripe test mode, no real money)',
  heading: 'Your feast is confirmed', subject: (n) => `Your holiday feast is confirmed, order ${n}`,
  intro: (o) => `Hello ${e(o.full_name)}, thank you for your order. We received your payment of <b>${cad(o.total)}</b>. Your food will be ready for pickup on ${day(o.pickup_date)} at ${clock(o.pickup_time)}.`,
  wa: (o) => `Hello ${o.full_name}, thank you for ordering from Thanjai Caterers!\n\nOrder ${o.order_no} is confirmed.`,
};
const FR = {
  V: 'Végétarien', N: 'Non végétarien', serves: (n, q) => (n ? `Pour ${String(n).replace(/\s*[–-]\s*/, ' à ')} personnes${q > 1 ? ' chacun' : ''}` : ''), included: 'Inclus', off: (p) => (p ? `Offre des Fêtes de ${String(p).replace('.', ',')}\u00a0%` : 'Offre spéciale des Fêtes'), gst: 'TPS', qst: 'TVQ', total: 'Total payé (CAD)', topups: 'Suppléments',
  no: 'Numéro de commande', pickup: 'Ramassage', where: 'Adresse de ramassage', party: 'Fête', requests: 'Demandes spéciales', none: 'Aucune', payment: 'Paiement', colon: '\u00a0:',
  paid: (o) => (o.card_last4 ? `Payé par ${o.card_brand || 'carte'}, carte se terminant par ${o.card_last4}` : 'Payé'), mock: 'COMMANDE D’ESSAI, aucune carte débitée', test: ' (mode test de Stripe, aucun argent réel)',
  heading: 'Votre festin est confirmé', subject: (n) => `Votre festin des Fêtes est confirmé, commande ${n}`,
  intro: (o) => `Bonjour ${e(o.full_name)}, merci pour votre commande. Nous avons reçu votre paiement de <b>${cad(o.total, 'fr')}</b>. Votre repas sera prêt à ramasser le ${day(o.pickup_date, 'fr')} à ${clock(o.pickup_time, 'fr')}.`,
  wa: (o) => `Bonjour ${o.full_name}, merci d’avoir commandé chez Thanjai Caterers!\n\nLa commande ${o.order_no} est confirmée.`,
};
const words = (lang) => (lang === 'fr' ? FR : EN);
// orders keep both languages of every name
const nm = (x, k, lang) => (lang === 'fr' && x[`${k}_fr`]) || x[k];
const itemsText = (o, lang) => o.items.map((l) => `${l.qty} x ${nm(l, 'name', lang)} (${words(lang)[l.diet]})`).join(', ');
const topupText = (a, lang) => `${a.qty} × ${nm(a, 'name', lang)}, ${nm(a, 'size', lang)}`;
const siteUrl = () => `${(process.env.PUBLIC_APP_URL || 'https://pm.thanjaicaterers.com/v1').replace(/\/$/, '')}/holiday`;

// Address of the customer page when it is published on another website (e.g. https://thanjaicaterers.com/Holidaypackage); empty = served from here
const pageUrl = () => (process.env.HOLIDAY_PAGE_URL || '').trim().replace(/\/$/, '');

const row = (k, v, s = '') => `<tr><td style="padding:4px 14px 4px 0;vertical-align:top;${s}">${k}</td><td style="padding:4px 0;text-align:right;white-space:nowrap;vertical-align:top;${s}">${v}</td></tr>`;
const info = (k, v) => (v ? `<tr><td style="padding:5px 14px 5px 0;color:#7a5a62;vertical-align:top">${k}</td><td style="padding:5px 0">${v}</td></tr>` : '');

const itemsHtml = (o, lang) => o.items.map((l) => `<div style="border-left:3px solid #d9a441;padding:2px 0 2px 14px;margin:0 0 18px">
  <b style="font-size:17px">${l.qty > 1 ? `${l.qty} × ` : ''}${e(nm(l, 'name', lang))}</b><br><span style="color:#7a5a62">${words(lang)[l.diet]}${l.serves ? `, ${e(words(lang).serves(l.serves, l.qty).toLowerCase())}` : ''}</span>
  <table style="border-collapse:collapse;font-size:14px;margin-top:6px">${l.picks.map((g) => info(e(nm(g, 'label', lang)), e(nm(g, 'dishes', lang).join(', ')))).join('')}${info(words(lang).included, e(nm(l, 'included', lang) || ''))}</table></div>`).join('')
  + (o.addons.length ? `<div style="border-left:3px solid #d9a441;padding:2px 0 2px 14px;margin:0 0 18px"><b style="font-size:17px">${words(lang).topups}</b><br>${o.addons.map((a) => e(topupText(a, lang))).join('<br>')}</div>` : '');
const billHtml = (o, lang) => { const w = words(lang); const c = (n) => cad(n, lang); return `<table style="border-collapse:collapse;width:100%;font-size:15px">
  ${o.items.map((l) => row(`${l.qty} × ${e(nm(l, 'name', lang))}`, c(l.regular_price * l.qty))).join('')}${o.addons.map((a) => row(e(topupText(a, lang)), c(a.price * a.qty))).join('')}
  ${Number(o.regular_amount) > Number(o.subtotal) ? row(w.off(Number(o.discount_pct)), `−${c(o.regular_amount - o.subtotal)}`, 'color:#1d6b3a') : ''}
  ${Number(o.gst_amount) ? row(w.gst, c(o.gst_amount)) : ''}${Number(o.qst_amount) ? row(w.qst, c(o.qst_amount)) : ''}
  ${row(`<b>${w.total}</b>`, `<b>${c(o.total)}</b>`, 'border-top:1px solid #ddd;padding-top:8px')}</table>`; };

const page = (s, heading, intro, o, lang, extra = '') => { const w = words(lang); const at = (d, t) => `${day(d, lang)}, ${clock(t, lang)}`; return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"></head><body style="margin:0;background:#f7f1f3;font-family:Arial,Helvetica,sans-serif;color:#2a1116">
<div style="max-width:600px;margin:0 auto;padding:24px 14px">
<div style="background:#6b0f24;padding:24px;color:#fff;border-bottom:4px solid #d9a441"><div style="color:#f0c974;font-size:15px">Thanjai Caterers</div><div style="font-size:26px;font-family:Georgia,serif;margin-top:4px">${heading}</div></div>
<div style="background:#fff;padding:24px;font-size:15px;line-height:1.5"><p style="margin:0 0 18px">${intro}</p>
<table style="border-collapse:collapse;font-size:15px;margin-bottom:20px">${info(w.no, `<b>${e(o.order_no)}</b>`)}${info(w.pickup, `<b>${at(o.pickup_date, o.pickup_time)}</b>`)}${info(w.where, e(s.pickup_address))}${info(w.party, at(o.event_date, o.event_time))}${extra}${info(w.requests, e(o.requests || w.none).replace(/\n/g, '<br>'))}${info(w.payment, o.pay_mode === 'mock' ? w.mock : `${e(w.paid(o))}${o.pay_mode === 'test' ? w.test : ''}`)}</table>
${itemsHtml(o, lang)}${billHtml(o, lang)}
<p style="font-size:13px;color:#7a5a62;border-top:1px solid #eee;padding-top:14px;margin:22px 0 0">Thanjai Caterers${s.phone ? `, ${e(s.phone)}` : ''}${s.contact_email ? `, ${e(s.contact_email)}` : ''}</p></div></div></body></html>`; };

const testTag = (o) => (o.pay_mode === 'live' ? '' : '[TEST] ');
const outcome = (r) => (r.sent ? 'sent' : `not sent: ${r.reason}`).slice(0, 190);

const customerMail = (s, o) => { const w = words(o.lang); return mailer.send({ account: account(),
  to: o.email, replyTo: s.contact_email || undefined, subject: `${testTag(o)}${w.subject(o.order_no)}`, html: page(s, w.heading, w.intro(o), o, o.lang),
}).then(outcome); };

/** node -e "require('dotenv').config(); require('./lib/modules/holiday_mail').testMail('you@example.com').then(console.log)" */
const testMail = async (to) => {
  const a = account(); const r = await mailer.send({ account: a, to, subject: 'Thanjai Holiday Packages: test e-mail', html: '<p>E-mail from Holiday Packages works.</p>' });
  return { sender: a ? a.user : `${process.env.SMTP_USER || 'none'} (shared mailbox)`, ...r };
};

const staffMail = (s, o) => mailer.send({ account: account(),
  to: s.notify_email, replyTo: o.email,
  subject: `${testTag(o)}Holiday order ${o.order_no}: pickup ${day(o.pickup_date)} ${clock(o.pickup_time)}, ${itemsText(o)}${o.addons.length ? ' + top-ups' : ''}`.slice(0, 200),
  html: page(s, `New holiday order ${e(o.order_no)}`, `Open it in <a href="${e(siteUrl())}/admin.html">Holiday admin</a>.`, o, 'en',
    info('Customer', e(o.full_name)) + info('Phone', e(o.phone)) + info('E-mail', e(o.email)) + info('Language', o.lang === 'fr' ? 'French' : 'English') + info('WhatsApp', o.whatsapp_ok === 'Y' ? 'Yes, please send the confirmation from Holiday admin' : 'Not requested')),
}).then(outcome);

// Template text to register with Meta is in docs/HOLIDAY_PACKAGES.md; the order of the values must stay the same.
const customerWhatsapp = async (s, o) => {
  if (o.whatsapp_ok !== 'Y') return 'not requested';
  if (!whatsapp.configured()) return 'to send'; // staff send it with the button in the admin
  return outcome(await whatsapp.sendTemplate({
    to: o.phone, template: process.env.WHATSAPP_HOLIDAY_TEMPLATE || 'thanjai_holiday_order', language: o.lang === 'fr' ? 'fr' : (process.env.WHATSAPP_HOLIDAY_LANG || 'en'),
    params: [o.full_name, o.order_no, itemsText(o, o.lang), `${day(o.pickup_date, o.lang)}, ${clock(o.pickup_time, o.lang)}`, s.pickup_address, `${cad(o.total, o.lang)} CAD`],
  }));
};
/** Ready-to-send text for the admin's "Send on WhatsApp" button, in the customer's language */
const whatsappText = (s, o) => { const L = o.lang; const w = words(L); return `${w.wa(o)}\n${o.items.map((l) => `• ${l.qty} x ${nm(l, 'name', L)} (${w[l.diet]})\n${l.picks.map((g) => `   ${nm(g, 'label', L)}${w.colon} ${nm(g, 'dishes', L).join(', ')}`).join('\n')}`).join('\n')}${o.addons.length ? `\n• ${w.topups}${w.colon} ${o.addons.map((a) => topupText(a, L)).join('; ')}` : ''}\n\n${w.pickup}${w.colon} ${day(o.pickup_date, L)}, ${clock(o.pickup_time, L)}\n${w.where}${w.colon} ${s.pickup_address}\n${w.total}${w.colon} ${cad(o.total, L)}`; };

module.exports = { ready, testMail, customerMail, staffMail, customerWhatsapp, whatsappText, siteUrl, pageUrl, day, clock, cad };
