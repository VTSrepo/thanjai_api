// Card payment for the Holiday Packages page: Stripe Checkout (Stripe's own secure card page, credit and debit cards).
//   HOLIDAY_STRIPE_SECRET_KEY      falls back to STRIPE_SECRET_KEY
//   HOLIDAY_STRIPE_WEBHOOK_SECRET  signing secret of the endpoint /v1/holiday/api/stripe/webhook
//   HOLIDAY_PAYMENT_MODE=TEST      practice payments without Stripe (never use on the live site)
// Without a key on the production server, checkout stays closed: an order can never be confirmed unpaid by accident.
const key = () => process.env.HOLIDAY_STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY || '';
let client = null;
const stripe = () => client || (client = require('stripe')(key()));
const cents = (n) => Math.round(Number(n) * 100);

/** live | test (Stripe test key) | mock (practice page) | off */
const mode = () => {
  if ((process.env.HOLIDAY_PAYMENT_MODE || '').toUpperCase() === 'TEST') return 'mock';
  if (key()) return /^(sk|rk)_live_/.test(key()) ? 'live' : 'test';
  return (process.env.ENV || 'dev') === 'production' ? 'off' : 'mock';
};

async function createSession(o, lines, addons, base) {
  const fr = o.lang === 'fr';
  const add = (name, amount, description) => ({ quantity: 1, price_data: { currency: 'cad', unit_amount: cents(amount), product_data: { name, ...(description ? { description: description.slice(0, 500) } : {}) } } });
  const line_items = lines.map((l) => ({ ...add(`${fr ? l.name_fr : l.name} (${l.diet === 'V' ? (fr ? 'végétarien' : 'Vegetarian') : (fr ? 'non végétarien' : 'Non-Vegetarian')})`, l.unit_price, l.picks.map((g) => (fr ? g.dishes_fr : g.dishes).join(', ')).join('; ')), quantity: l.qty }));
  addons.forEach((a) => line_items.push({ ...add(`${fr ? a.name_fr : a.name} (${fr ? a.size_fr : a.size})`, a.price), quantity: a.qty }));
  if (Number(o.gst_amount)) line_items.push(add(fr ? 'TPS' : 'GST', o.gst_amount));
  if (Number(o.qst_amount)) line_items.push(add(fr ? 'TVQ' : 'QST', o.qst_amount));
  const sum = line_items.reduce((s, l) => s + l.price_data.unit_amount * l.quantity, 0);
  if (sum !== cents(o.total)) throw new Error(`Stripe total ${sum} does not match order total ${cents(o.total)}`);
  const q = `order=${encodeURIComponent(o.order_no)}&t=${o.token}`;
  const metadata = { shop: 'thanjai-holiday', order_no: o.order_no };
  return stripe().checkout.sessions.create({
    mode: 'payment', payment_method_types: ['card'], line_items, customer_email: o.email, client_reference_id: o.order_no, locale: fr ? 'fr-CA' : 'en',
    metadata, payment_intent_data: { description: `Thanjai holiday order ${o.order_no}`, metadata },
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60, // Stripe's shortest allowed time is 30 minutes
    success_url: `${base}/api/pay/return?${q}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/api/pay/return?${q}&cancelled=1`,
  });
}

/** { paid, expired, order_no, amount, intent, brand, last4, receipt_url } */
async function check(ref) {
  const s = await stripe().checkout.sessions.retrieve(ref, { expand: ['payment_intent.payment_method', 'payment_intent.latest_charge'] });
  const pi = s.payment_intent || {};
  const card = (pi.payment_method && pi.payment_method.card) || {};
  return {
    ref: s.id, paid: s.payment_status === 'paid', expired: s.status === 'expired', shop: (s.metadata || {}).shop, order_no: (s.metadata || {}).order_no, amount: s.amount_total,
    currency: s.currency, intent: pi.id || null, brand: card.brand || null, last4: card.last4 || null, receipt_url: (pi.latest_charge && pi.latest_charge.receipt_url) || null,
  };
}
const expire = (ref) => stripe().checkout.sessions.expire(ref);

function webhookEvent(rawBody, signature) {
  const secret = process.env.HOLIDAY_STRIPE_WEBHOOK_SECRET;
  if (!secret || !key()) throw new Error('HOLIDAY_STRIPE_WEBHOOK_SECRET is not set');
  return stripe().webhooks.constructEvent(rawBody, signature, secret);
}
module.exports = { mode, createSession, check, expire, webhookEvent, cents };
