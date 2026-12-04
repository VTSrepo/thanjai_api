/**
 * Stripe Checkout (hosted payment page) for Tanjo Foods.
 *
 * Settings (embedded: TANJO_ prefix only, so the meals/subscription Stripe keys are never picked up by accident):
 *   TANJO_PAYMENT_MODE=STRIPE
 *   TANJO_STRIPE_SECRET_KEY=sk_test_...        (or a restricted key rk_test_... with Checkout Sessions write)
 *   TANJO_STRIPE_WEBHOOK_SECRET=whsec_...      (signing secret of the Tanjo webhook endpoint)
 *
 * Flow:  order placed -> Checkout Session -> customer pays on stripe.com
 *        -> success_url  (api/payments/stripe/return)  verifies the session and shows the order
 *        -> webhook      (api/payments/stripe/webhook)  marks paid even if the customer closes the browser
 * Both paths call markPaid(), which is idempotent.
 */
const conf = require("../config");

let client = null, clientKey = null;
function stripe() {
  const key = conf.env("STRIPE_SECRET_KEY", "");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  if (!client || clientKey !== key) { client = require("stripe")(key); clientKey = key; }
  return client;
}
const isLive = () => /^(sk|rk)_live_/.test(conf.env("STRIPE_SECRET_KEY", ""));
const cents = n => Math.round(Number(n) * 100);

/**
 * Creates a Checkout Session for an order.
 *  o      – orders row,  items – order_items rows (with product_name_fr)
 *  base   – absolute URL of the shop root, e.g. https://pm.thanjaicaterers.com/v1/tanjo
 */
async function createSession(o, items, base) {
  const fr = o.lang === "fr";
  const line_items = items.map(i => ({
    quantity: i.qty,
    price_data: { currency: "cad", unit_amount: cents(i.unit_price),
      product_data: { name: ((fr && i.product_name_fr) || i.product_name) + (i.pack_size_label ? ` (${i.pack_size_label})` : ""),
                      metadata: { sku: i.sku } } },
  }));
  const extra = (name, amt) => { if (Number(amt) > 0) line_items.push({ quantity: 1, price_data: { currency: "cad", unit_amount: cents(amt), product_data: { name } } }); };
  extra(fr ? "Livraison" : "Delivery", o.delivery_fee);
  extra(fr ? "TPS (5 %)" : "GST (5%)", o.gst_amount);
  extra(fr ? "TVQ (9,975 %)" : "QST (9.975%)", o.qst_amount);

  // the session total must equal the order total to the cent
  const sum = line_items.reduce((s, l) => s + l.price_data.unit_amount * l.quantity, 0);
  if (sum !== cents(o.grand_total)) throw new Error(`Stripe total ${sum} ≠ order total ${cents(o.grand_total)} (${o.order_no})`);

  const q = `order=${encodeURIComponent(o.order_no)}&t=${o.access_token}`;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    line_items,
    customer_email: o.cust_email,
    client_reference_id: o.order_no,
    locale: fr ? "fr-CA" : "en",
    metadata: { order_no: o.order_no, shop: "tanjofoods" },
    payment_intent_data: { description: `Tanjo Foods order ${o.order_no}`, metadata: { order_no: o.order_no, shop: "tanjofoods" } },
    expires_at: Math.floor(Date.now() / 1000) + 60 * 60,          // link valid 1 hour
    success_url: `${base}/api/payments/stripe/return?${q}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/api/payments/stripe/return?${q}&cancelled=1`,
  });
  return session;
}

/** Session with payment details, for markPaid() */
async function getSession(id) {
  return stripe().checkout.sessions.retrieve(id, { expand: ["payment_intent.payment_method", "payment_intent.latest_charge"] });
}

function verifyWebhook(rawBody, signature) {
  const secret = conf.env("STRIPE_WEBHOOK_SECRET", "");
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
  return stripe().webhooks.constructEvent(rawBody, signature, secret);
}

module.exports = { createSession, getSession, verifyWebhook, isLive };
