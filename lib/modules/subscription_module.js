// Online subscriber module: weekly meal plans sold to the public (in-house replacement for the Shopify site).
//
// Week cycle (one "week" = one delivery date):
//   admin builds the menu for a delivery date (draft) -> publishes it -> customers pick meals until the cutoff
//   -> cutoff run: subscribers who did not pick get chef's choice, saved cards are charged, orders lock
//   -> kitchen run: confirmed meals are totalled per dish into one indent per producing kitchen
//   -> delivery: orders marked delivered (packing slips / route sheet from the admin screen).
const moment = require('moment-timezone');
const BaseDao = require('../dao/base_dao');
const { signToken, hashPassword, verifyPassword } = require('../../common/auth');
const pay = require('./sub_payments');

const TZ = process.env.INVOICE_TZ || 'America/Toronto';
const SHOP_ORG = process.env.SHOP_ORG_ID || 'TR';
const ok = (extra) => ({ status: 200, code: 200, message: 'Success', developerMessage: 'Success', ...extra });
const fail = (status, message, extra) => ({ status, code: status * 10, message, developerMessage: message, ...extra });
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
// The DB connection uses timezone 'Z': DATE values arrive as UTC midnight, and cutoff_at (a local wall-clock time)
// arrives as that wall-clock time in UTC - so both are read back with moment.utc.
const ymd = (d) => (d ? (typeof d === 'string' ? d.slice(0, 10) : moment.utc(d).format('YYYY-MM-DD')) : null);
const wall = (d, f = 'YYYY-MM-DD HH:mm') => (d ? moment.utc(d).format(f) : null);
const nowLocal = () => moment().tz(TZ);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POSTAL_RE = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;
const fsa = (postal) => String(postal || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
const STATUS_LABEL = { O: 'Choosing meals', P: 'Awaiting payment', C: 'Confirmed', F: 'Payment failed', K: 'In kitchen', D: 'Delivered', S: 'Skipped', X: 'Cancelled' };

// V Veg Curry, N Non-Veg Curry, C Mix Curry (customer mixes veg and non-veg curries), M Combo (dishes whose Product Master Category is COMBO)
const PLAN_TYPE = { V: 'Veg Curry', N: 'Non-Veg Curry', C: 'Mix Curry', M: 'Combo' };
/** A dish is a combo when its Product Master Category is named COMBO. */
const isCombo = (m) => !!Number(m.combo || 0);
/**
 * Can this dish be chosen in this plan? Combo plans: COMBO-category dishes only. The curry plans leave COMBO dishes out:
 * Veg Curry veg dishes, Non-Veg Curry non-veg and egg dishes, Mix Curry any (the customer mixes).
 */
const allowedIn = (plan, m) => {
  if (m.topup_ticked) return false; // a dish ticked "Eligible for Top-up" is offered only as a top-up, never as a plan meal
  if (plan.plan_type === 'M') return isCombo(m);
  if (isCombo(m)) return false;
  if (plan.plan_type === 'C') return true;
  return plan.plan_type === 'V' ? m.diet === 'V' : ['N', 'E'].includes(m.diet);
};
/** SQL: 1 when the product's Category is COMBO (needs product_master p). */
const COMBO_SQL = `MAX(CASE WHEN UPPER(TRIM((SELECT cm.category_name FROM category_master cm WHERE cm.category_code = p.category_code))) = 'COMBO' THEN 1 ELSE 0 END)`;
/** Veg / Non-Veg Curry plans have a fixed weekly price set by the restaurant; Mix Curry and Combo plans are priced by the dishes chosen. */
const isFixed = (plan) => plan.plan_type === 'V' || plan.plan_type === 'N';
/** What a Veg / Non-Veg week costs: the weekly price less the plan's discount % (0 = no offer running). */
const weeklyPrice = (plan) => money(Number(plan.price || 0) * (1 - Number(plan.discount_pct || 0) / 100));
/**
 * Price of one meal of this dish in this plan.
 * Veg / Non-Veg: the plan's weekly price shared over its meals (any dish of that diet, the price does not change).
 * Combo: regular price less a discount - the dish's discount in this plan if set, else the dish's own discount, else the plan's.
 */
const unitPrice = (plan, m, overrides) => {
  if (isFixed(plan)) return Number(plan.price) > 0 ? money(weeklyPrice(plan) / plan.meals_per_week) : null;
  if (m.price === null || m.price === undefined) return null;
  const own = m.dish_discount !== null && m.dish_discount !== undefined ? Number(m.dish_discount) : null;
  const pct = overrides && overrides[m.product_id] !== undefined ? Number(overrides[m.product_id]) : own !== null ? own : Number(plan.discount_pct || 0);
  return money(Number(m.price) * (1 - pct / 100));
};
const pctOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
/**
 * Meals at regular dish prices, before the plan discount - shown on the bill so customers see what they save.
 * Never below what the plan charges (a Veg / Non-Veg week priced above its dishes' regular prices shows no saving).
 */
const regularOf = (items, byId, subtotal) => {
  const r = (items || []).reduce((n, it) => {
    const m = byId[it.product_id];
    const p = m && m.price !== null && m.price !== undefined ? Number(m.price) : Number(it.unit_price || 0);
    return n + Number(it.qty) * p;
  }, 0);
  return Math.max(money(r), money(subtotal));
};
/** Discount code amount on a week's meals: percent or fixed amount, never more than the meals. */
const promoAmount = (promo, subtotal) => {
  if (!promo) return 0;
  const v = promo.discount_type === 'A' ? Number(promo.discount_value) : (Number(subtotal) * Number(promo.discount_value)) / 100;
  return money(Math.max(0, Math.min(Number(subtotal), v)));
};
const PROMO_RE = /^[A-Z0-9_-]{3,30}$/;
const cleanCode = (c) => String(c || '').trim().toUpperCase();

// ---------- Top-ups (migration 020) ----------
// Extra dishes from the week's menu that customers add to their order at the dish's normal online price.
// Until migration 020 has run, everything works as before with top-ups switched off.
const TOPUP_MAX = 20; // of each dish
let topupReady = false;
let topupChecked = 0;
/** Offered to customers today: switched on, online, priced, and today within its dates (no dates = until switched off). */
const topupLive = (m, today) => m.topup === 'Y' && m.online === 'Y' && Number(m.price) > 0
  && (!m.topup_from || m.topup_from <= today) && (!m.topup_until || m.topup_until >= today);
const topupSum = (list) => money((list || []).reduce((n, x) => n + Number(x.qty) * Number(x.unit_price || 0), 0));
const qtyMap = (list) => {
  const m = {};
  (list || []).forEach((x) => { const q = parseInt(x.qty, 10); if (q > 0) m[x.product_id] = (m[x.product_id] || 0) + q; });
  return m;
};
const sameQty = (a, b) => {
  const x = qtyMap(a); const y = qtyMap(b);
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => x[k] === y[k]);
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Veg Curry plans are offered veg top-ups only; every other plan all of them. */
const topupFor = (plan, m) => !plan || plan.plan_type !== 'V' || m.diet === 'V';
const title = (n) => String(n || '').toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());

// E-mails (same SMTP set-up as reservations). Sent after the change is saved, without waiting - an e-mail problem never stops an order.
const { subMail } = require('./sub_mail');
const later = (fn) => setImmediate(() => { fn().catch(() => {}); });

class SubscriptionModule extends BaseDao {
  // ---------- helpers ----------
  async _seq(conn, org_id, type, prefix) {
    await conn.query(`INSERT IGNORE INTO vts_seq_generator (seq_type, branch_id, last_seq_no) VALUES (?, ?, 0)`, [type, org_id]);
    await conn.query(`UPDATE vts_seq_generator SET last_seq_no = LAST_INSERT_ID(last_seq_no + 1) WHERE seq_type = ? AND branch_id = ?`, [type, org_id]);
    const [r] = await conn.query(`SELECT LAST_INSERT_ID() AS n`);
    return `${prefix}${String(r.n).padStart(6, '0')}`;
  }

  async _settings(conn, org_id) {
    const [s] = await conn.query(`SELECT * FROM sub_settings WHERE org_id = ?`, [org_id]);
    return s || { org_id, delivery_weekday: 0, cutoff_days_before: 3, cutoff_time: '23:59', gst_rate: 5, qst_rate: 9.975, taxable: 'Y', min_meals: 5 };
  }

  _cutoffFor(delivery_date, s) {
    const [h, m] = String(s.cutoff_time || '23:59').split(':').map(Number);
    return moment.tz(delivery_date, 'YYYY-MM-DD', TZ).subtract(s.cutoff_days_before, 'days').hour(h).minute(m).second(0);
  }

  /**
   * The week's bill. subtotal = meals after the plan discount; extra.regular = meals at regular prices (the plan discount
   * is the difference); extra.promo = discount code row (taken off the meals). Delivery is added, then GST / QST.
   */
  _price(subtotal, zone, s, extra = {}) {
    subtotal = money(subtotal);
    const regular_amount = extra.regular !== undefined && extra.regular !== null ? Math.max(money(extra.regular), subtotal) : subtotal;
    const promo_discount = promoAmount(extra.promo, subtotal);
    const delivery_fee = money(zone ? zone.delivery_fee : 0);
    // extra.topups = top-ups at their own price (no plan discount, no discount code); undefined = top-ups not in use
    const topups = extra.topups === undefined || extra.topups === null ? null : money(extra.topups);
    const base = money(subtotal - promo_discount + (topups || 0) + delivery_fee);
    const gst_amount = s.taxable === 'Y' ? money((base * Number(s.gst_rate)) / 100) : 0;
    const qst_amount = s.taxable === 'Y' ? money((base * Number(s.qst_rate)) / 100) : 0;
    return {
      subtotal, regular_amount, promo_code: extra.promo ? extra.promo.promo_code : null, promo_discount,
      ...(topups === null ? {} : { topup_amount: topups }),
      delivery_fee, gst_amount, qst_amount, total: money(base + gst_amount + qst_amount),
    };
  }

  /** Has migration 020 run? (checked again at most every 30 s until it has) */
  async _topupReady(conn) {
    if (topupReady) return true;
    if (Date.now() - topupChecked < 30000) return false;
    topupChecked = Date.now();
    const [c] = await conn.query(
      `SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (
         (TABLE_NAME = 'product_master' AND COLUMN_NAME IN ('sub_topup','sub_topup_from','sub_topup_until','sub_size','sub_size_fr','sub_name_fr'))
         OR (TABLE_NAME = 'sub_order' AND COLUMN_NAME = 'topup_amount') OR (TABLE_NAME = 'sub_order_item' AND COLUMN_NAME = 'added_via'))`);
    const [k] = await conn.query(`SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sub_order_item' AND INDEX_NAME = 'PRIMARY' AND COLUMN_NAME = 'added_via'`);
    const [t] = await conn.query(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sub_topup_log'`);
    topupReady = Number(c.n) === 8 && Number(k.n) === 1 && Number(t.n) === 1;
    return topupReady;
  }

  /** Top-ups offered with this menu (what the "Top up your order" strip shows). */
  _topupsOut(menu) {
    return menu.filter((m) => m.topup_live).map((m) => ({
      product_id: m.product_id, name: m.name, name_fr: m.name_fr || null, size: m.size || null, size_fr: m.size_fr || null,
      price: Number(m.price), image_url: m.image_url, diet: m.diet,
    }));
  }

  /**
   * Validates top-ups sent by the customer against the week's menu. Dishes already among the meals are not added again;
   * a Veg Curry plan takes veg top-ups only. Returns { list:[{product_id, qty, unit_price, added_via}], amount } or { error }.
   */
  _checkTopups(menu, sent, mealItems, plan) {
    const byId = Object.fromEntries(menu.map((m) => [m.product_id, m]));
    const meal = new Set((mealItems || []).map((i) => i.product_id));
    const out = {};
    for (const t of sent || []) {
      const q = parseInt(t.qty, 10);
      if (!q) continue;
      if (!(q > 0 && q <= TOPUP_MAX)) return { error: `Choose up to ${TOPUP_MAX} of each top-up` };
      const m = byId[t.product_id];
      if (!m || !m.topup_live) return { error: 'One of the top-ups is no longer available. Please check your order.' };
      if (meal.has(t.product_id)) continue;
      if (!topupFor(plan, m)) return { error: `${m.name} is not vegetarian - ${plan.plan_name} takes veg top-ups only` };
      out[t.product_id] = Math.min(TOPUP_MAX, (out[t.product_id] || 0) + q);
    }
    const list = Object.entries(out).map(([product_id, qty]) => ({ product_id, qty, unit_price: money(byId[product_id].price), added_via: 'TOPUP' }));
    return { list, amount: topupSum(list) };
  }

  /** Top-up lines already on an order (their price stays what it was when added). */
  async _orderTopups(conn, org_id, order_id) {
    const rows = await conn.query(`SELECT product_id, qty, unit_price FROM sub_order_item WHERE org_id = ? AND order_id = ? AND added_via = 'TOPUP'`, [org_id, order_id]);
    return rows.map((r) => ({ product_id: r.product_id, qty: Number(r.qty), unit_price: Number(r.unit_price || 0), added_via: 'TOPUP' }));
  }

  async _promoRow(conn, org_id, code) {
    if (!code) return null;
    const [p] = await conn.query(`SELECT * FROM sub_promo WHERE org_id = ? AND promo_code = ?`, [org_id, cleanCode(code)]);
    return p || null;
  }

  /**
   * Can this customer use this discount code on a week whose meals cost `subtotal`?
   * order_id = the order it is for (its own use is not counted). Returns { promo } or { error }.
   */
  async _promoCheck(conn, org_id, code, { customer_id, subtotal, order_id }) {
    const c = cleanCode(code);
    if (!c) return { error: 'Enter a discount code' };
    const p = await this._promoRow(conn, org_id, c);
    if (!p || p.status !== 'A') return { error: `"${c}" is not a valid discount code` };
    const today = nowLocal().format('YYYY-MM-DD');
    if (p.valid_from && ymd(p.valid_from) > today) return { error: `${c} can be used from ${moment(ymd(p.valid_from)).format('D MMM YYYY')}` };
    if (p.valid_to && ymd(p.valid_to) < today) return { error: `${c} has expired` };
    if (p.min_subtotal !== null && Number(subtotal) < Number(p.min_subtotal)) return { error: `${c} needs meals of at least ${money(p.min_subtotal).toFixed(2)}` };
    const others = `promo_code = ? AND status NOT IN ('S','X') AND order_id <> ?`;
    if (p.max_uses !== null) {
      const [u] = await conn.query(`SELECT COUNT(*) AS n FROM sub_order WHERE org_id = ? AND ${others}`, [org_id, c, order_id || '']);
      if (Number(u.n) >= p.max_uses) return { error: `${c} has been fully used` };
    }
    if (p.max_per_customer !== null) {
      const [u] = await conn.query(`SELECT COUNT(*) AS n FROM sub_order WHERE org_id = ? AND customer_id = ? AND ${others}`, [org_id, customer_id, c, order_id || '']);
      if (Number(u.n) >= p.max_per_customer) return { error: `You have already used ${c}` };
    }
    if (p.new_customers_only === 'Y') {
      const [u] = await conn.query(`SELECT COUNT(*) AS n FROM sub_order WHERE org_id = ? AND customer_id = ? AND status IN ('C','K','D') AND order_id <> ?`, [org_id, customer_id, order_id || '']);
      if (Number(u.n) > 0) return { error: `${c} is for new customers' first order` };
    }
    return { promo: p };
  }

  _promoOut(p, subtotal) {
    const amount = promoAmount(p, subtotal);
    return {
      promo_code: p.promo_code, description: p.description, discount_type: p.discount_type, discount_value: Number(p.discount_value), amount,
      label: p.discount_type === 'A' ? `${Number(p.discount_value).toFixed(2)} off` : `${Number(p.discount_value)}% off`,
    };
  }

  async _zoneFor(conn, org_id, postal) {
    const p = fsa(postal);
    if (p.length < 3) return null;
    const zones = await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND status = 'A' ORDER BY sort_order, zone_name`, [org_id]);
    // the most specific match wins (H3B beats H3 beats H), then the zone order
    let best = null;
    let bestLen = 0;
    zones.forEach((z) => {
      const len = Math.max(0, ...z.postal_prefixes.toUpperCase().split(/[\s,;]+/).filter((x) => x && p.startsWith(x)).map((x) => x.length));
      if (len > bestLen) { best = z; bestLen = len; }
    });
    return best;
  }

  async _menu(conn, org_id, delivery_date) {
    const tp = await this._topupReady(conn);
    const today = nowLocal().format('YYYY-MM-DD');
    const rows = await conn.query(
      `SELECT mi.product_id, mi.sort_order, mi.chef_pick, mi.max_qty,
              MAX(p.product_name) AS name, MAX(p.uom) AS uom, MAX(p.sub_description) AS description, MAX(p.sub_diet) AS diet,
              MAX(p.sub_allergens) AS allergens, MAX(p.sub_image_url) AS image_url,
              MAX(p.sub_price) AS price, MAX(p.sub_kind) AS kind, MAX(p.sub_costly) AS costly, MAX(p.sub_discount_pct) AS dish_discount,
              MAX(COALESCE(p.producing_branch_id, p.branch_id)) AS kitchen_id, ${COMBO_SQL} AS combo
              ${tp ? `, MAX(p.sub_enabled) AS online, MAX(p.sub_topup) AS topup, MAX(p.sub_topup_from) AS topup_from, MAX(p.sub_topup_until) AS topup_until,
                     MAX(p.sub_size) AS size, MAX(p.sub_size_fr) AS size_fr, MAX(p.sub_name_fr) AS name_fr` : ''}
         FROM sub_menu_item mi JOIN product_master p ON p.org_id = mi.org_id AND p.product_id = mi.product_id
        WHERE mi.org_id = ? AND mi.delivery_date = ?
        GROUP BY mi.product_id, mi.sort_order, mi.chef_pick, mi.max_qty
        ORDER BY mi.sort_order, name`, [org_id, delivery_date]);
    return rows.map(({ online, topup, topup_from, topup_until, ...m }) => {
      const out = { ...m, price: m.price === null ? null : Number(m.price), dish_discount: pctOrNull(m.dish_discount), kind: m.kind || 'C', costly: m.costly || 'N', combo: Number(m.combo) ? 1 : 0 };
      out.topup_live = tp ? topupLive({ online, topup, price: out.price, topup_from: ymd(topup_from), topup_until: ymd(topup_until) }, today) : false;
      out.topup_ticked = tp && topup === 'Y';
      return out;
    });
  }

  /** Per-dish discounts: { plan_id: { product_id: pct } } */
  async _overrides(conn, org_id) {
    const rows = await conn.query(`SELECT plan_id, product_id, discount_pct FROM sub_plan_discount WHERE org_id = ?`, [org_id]);
    const out = {};
    rows.forEach((r) => { (out[r.plan_id] = out[r.plan_id] || {})[r.product_id] = Number(r.discount_pct); });
    return out;
  }

  /** Plans for customers, with "from" prices worked out from the dishes they can choose. */
  _plansOut(plans, dishes, overrides) {
    return plans.map((p) => {
      const ov = overrides[p.plan_id] || {};
      const usable = dishes.filter((m) => allowedIn(p, m) && (isFixed(p) || unitPrice(p, m, ov) !== null));
      let from = null;
      let perMeal = null;
      if (isFixed(p)) {
        if (Number(p.price) > 0) { from = weeklyPrice(p); perMeal = money(weeklyPrice(p) / p.meals_per_week); }
      } else {
        const prices = usable.map((m) => unitPrice(p, m, ov));
        if (prices.length) { perMeal = Math.min(...prices); from = money(perMeal * p.meals_per_week); }
      }
      return {
        plan_id: p.plan_id, plan_name: p.plan_name, plan_type: p.plan_type, type_label: PLAN_TYPE[p.plan_type] || p.plan_type,
        // price = what the customer pays a week (Veg / Non-Veg: after the plan discount); list_price = before it
        meals_per_week: p.meals_per_week, price: isFixed(p) ? weeklyPrice(p) : Number(p.price), list_price: Number(p.price), fixed: isFixed(p), discount_pct: Number(p.discount_pct), offer_label: p.offer_label || null, max_costly: p.max_costly, description: p.description,
        overrides: ov, from_per_meal: perMeal, from_price: from, dishes: usable.length,
        ready: from !== null, // Veg / Non-Veg plans need their weekly price
      };
    });
  }

  /** Dishes customers can see when no week is published (for "from" prices on the landing page). */
  async _pricedDishes(conn, org_id) {
    const tp = await this._topupReady(conn);
    const rows = await conn.query(
      `SELECT product_id, MAX(product_name) AS name, MAX(sub_diet) AS diet, MAX(sub_price) AS price, MAX(sub_kind) AS kind, MAX(sub_costly) AS costly, MAX(sub_discount_pct) AS dish_discount,
              MAX(sub_description) AS description, MAX(sub_allergens) AS allergens, MAX(sub_image_url) AS image_url, ${COMBO_SQL} AS combo
              ${tp ? ', MAX(sub_topup) AS topup' : ''}
         FROM product_master p WHERE org_id = ? AND sub_enabled = 'Y' AND sub_price IS NOT NULL GROUP BY product_id ORDER BY name`, [org_id]);
    return rows.map(({ topup, ...m }) => ({ ...m, price: Number(m.price), dish_discount: pctOrNull(m.dish_discount), kind: m.kind || 'C', costly: m.costly || 'N', combo: Number(m.combo) ? 1 : 0, topup_ticked: topup === 'Y' }));
  }

  /** The week customers can order for now: the earliest published week whose cutoff has not passed. */
  async _openWeek(conn, org_id) {
    const [w] = await conn.query(
      `SELECT * FROM sub_menu_week WHERE org_id = ? AND status = 'P' AND cutoff_at > ? ORDER BY delivery_date LIMIT 1`,
      [org_id, nowLocal().format('YYYY-MM-DD HH:mm:ss')]);
    return w || null;
  }

  _weekOut(w) {
    if (!w) return null;
    return { delivery_date: ymd(w.delivery_date), cutoff_at: wall(w.cutoff_at), status: w.status, note: w.note };
  }

  async _orderItems(conn, org_id, order_ids) {
    if (!order_ids.length) return {};
    const tp = await this._topupReady(conn);
    const via = tp ? ', oi.added_via' : '';
    const rows = await conn.query(
      `SELECT oi.order_id, oi.product_id, oi.qty, oi.unit_price${via}, MAX(p.product_name) AS name
         FROM sub_order_item oi JOIN product_master p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        WHERE oi.org_id = ? AND oi.order_id IN (?) GROUP BY oi.order_id, oi.product_id, oi.qty, oi.unit_price${via}
        ORDER BY ${tp ? "oi.added_via = 'TOPUP', " : ''}name`, [org_id, order_ids]);
    const m = {};
    rows.forEach((r) => (m[r.order_id] = m[r.order_id] || []).push({
      product_id: r.product_id, name: r.name, qty: r.qty, unit_price: r.unit_price === null ? null : Number(r.unit_price), topup: r.added_via === 'TOPUP',
    }));
    return m;
  }

  _orderOut(o, items) {
    return {
      order_id: o.order_id, subscription_id: o.subscription_id || null, delivery_date: ymd(o.delivery_date), plan_id: o.plan_id, meals: o.meals, status: o.status,
      status_label: STATUS_LABEL[o.status] || o.status, picked_by: o.picked_by,
      subtotal: Number(o.subtotal), delivery_fee: Number(o.delivery_fee), gst_amount: Number(o.gst_amount),
      regular_amount: o.regular_amount === null || o.regular_amount === undefined ? Number(o.subtotal) : Number(o.regular_amount),
      plan_discount: money(Math.max(0, (o.regular_amount === null || o.regular_amount === undefined ? Number(o.subtotal) : Number(o.regular_amount)) - Number(o.subtotal))),
      promo_code: o.promo_code || null, promo_discount: Number(o.promo_discount || 0), topup_amount: Number(o.topup_amount || 0),
      qst_amount: Number(o.qst_amount), total: Number(o.total),
      ship_name: o.ship_name, ship_phone: o.ship_phone, ship_address: o.ship_address, ship_postal: o.ship_postal,
      zone_id: o.zone_id, delivery_notes: o.delivery_notes, delivered_date: o.delivered_date,
      items: items || [],
    };
  }

  /**
   * Validates a meal selection against the week's menu and the plan's rules (dish type, meal count, costly limit)
   * and prices it. Returns { items:[{product_id, qty, unit_price}], subtotal } or { error }.
   */
  _checkItems(menu, plan, meals, items, overrides) {
    const byId = Object.fromEntries(menu.map((m) => [m.product_id, m]));
    const clean = {};
    for (const it of items || []) {
      const q = parseInt(it.qty, 10);
      if (!q) continue;
      if (q < 0) return { error: 'Quantities must be positive' };
      const m = byId[it.product_id];
      if (!m) return { error: 'A selected meal is not on this week\'s menu' };
      if (m.topup_ticked) return { error: `${m.name} is a top-up item - add it from "Top up your order" instead` };
      if (!allowedIn(plan, m)) return { error: `${m.name} is not part of ${plan.plan_name} (${PLAN_TYPE[plan.plan_type]} plan)` };
      if (unitPrice(plan, m, overrides) === null) return { error: `${m.name} has no price yet - please choose another dish` };
      clean[it.product_id] = (clean[it.product_id] || 0) + q;
    }
    const total = Object.values(clean).reduce((s, q) => s + q, 0);
    if (total !== meals) return { error: `Please choose exactly ${meals} meals (you have ${total})` };
    if (plan.max_costly !== null && plan.max_costly !== undefined) {
      const costly = Object.entries(clean).filter(([id]) => byId[id].costly === 'Y').reduce((n, [, q]) => n + q, 0);
      if (costly > plan.max_costly) return { error: `You can choose up to ${plan.max_costly} premium dish${plan.max_costly === 1 ? '' : 'es'} (marked Premium) in ${plan.plan_name} - you have ${costly}` };
    }
    const list = Object.entries(clean).map(([product_id, qty]) => ({ product_id, qty, unit_price: unitPrice(plan, byId[product_id], overrides) }));
    const subtotal = isFixed(plan) ? weeklyPrice(plan) : money(list.reduce((n, x) => n + x.qty * x.unit_price, 0));
    return { items: list, subtotal, regular: regularOf(list, byId, subtotal) };
  }

  /**
   * Chef's choice for a plan: spread the meals over the chef picks the plan allows (or all its dishes), honouring a
   * veg preference for Combo plans and the plan's premium-dish limit. Returns priced items (may be empty if the menu
   * has no dish for the plan).
   */
  _chefChoice(menu, plan, meals, diet_pref, overrides) {
    const ok = menu.filter((m) => allowedIn(plan, m) && unitPrice(plan, m, overrides) !== null);
    let pool = ok.filter((m) => m.chef_pick === 'Y');
    if (!pool.length) pool = ok.slice();
    if (!isFixed(plan) && diet_pref === 'V') {
      const veg = (pool.some((m) => m.diet === 'V') ? pool : ok).filter((m) => m.diet === 'V');
      if (veg.length) pool = veg;
    }
    if (!pool.length) return [];
    const cap = plan.max_costly === null || plan.max_costly === undefined ? Infinity : plan.max_costly;
    const counts = {};
    let costly = 0;
    let i = 0;
    for (let n = 0; n < meals; n++) {
      let pick = null;
      for (let k = 0; k < pool.length; k++) {
        const m = pool[(i + k) % pool.length];
        if (m.costly !== 'Y' || costly < cap) { pick = m; i = (i + k + 1) % pool.length; break; }
      }
      if (!pick) pick = ok.filter((m) => m.costly !== 'Y').sort((a, b) => a.price - b.price)[0] || pool[0];
      if (pick.costly === 'Y') costly++;
      counts[pick.product_id] = (counts[pick.product_id] || 0) + 1;
    }
    const byId = Object.fromEntries(ok.map((m) => [m.product_id, m]));
    return Object.entries(counts).map(([product_id, qty]) => ({ product_id, qty, unit_price: unitPrice(plan, byId[product_id], overrides) }));
  }

  _shipFrom(c) {
    return {
      ship_name: c.full_name, ship_phone: c.phone,
      ship_address: [c.address_line1, c.address_line2, c.city].filter(Boolean).join(', '),
      ship_postal: c.postal_code, zone_id: c.zone_id, delivery_notes: c.delivery_notes,
    };
  }

  /** Replaces an order's lines: the plan's meals plus any top-ups (added_via 'TOPUP'). */
  async _writeItems(conn, org_id, order_id, items) {
    const tp = await this._topupReady(conn);
    await conn.query(`DELETE FROM sub_order_item WHERE org_id = ? AND order_id = ?`, [org_id, order_id]);
    for (const it of items) {
      const price = it.unit_price === undefined ? null : it.unit_price;
      if (tp) {
        await conn.query(`INSERT INTO sub_order_item (org_id, order_id, product_id, qty, unit_price, added_via) VALUES (?, ?, ?, ?, ?, ?)`,
          [org_id, order_id, it.product_id, it.qty, price, it.added_via === 'TOPUP' ? 'TOPUP' : 'PLAN']);
      } else if (it.added_via !== 'TOPUP') {
        await conn.query(`INSERT INTO sub_order_item (org_id, order_id, product_id, qty, unit_price) VALUES (?, ?, ?, ?, ?)`, [org_id, order_id, it.product_id, it.qty, price]);
      }
    }
  }

  // ---------- public (no login) ----------
  async shopInfo() {
    const conn = await this.getReadConnection();
    try {
      const s = await this._settings(conn, SHOP_ORG);
      const plans = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND status = 'A' ORDER BY sort_order, meals_per_week`, [SHOP_ORG]);
      const zones = await conn.query(`SELECT zone_name, delivery_fee FROM sub_zone WHERE org_id = ? AND status = 'A' ORDER BY sort_order, zone_name`, [SHOP_ORG]);
      const week = await this._openWeek(conn, SHOP_ORG);
      const menu = week ? await this._menu(conn, SHOP_ORG, ymd(week.delivery_date)) : [];
      const overrides = await this._overrides(conn, SHOP_ORG);
      const priced = menu.length ? menu : await this._pricedDishes(conn, SHOP_ORG);
      return ok({
        shop: {
          name: s.shop_name || 'Weekly Meals', support_email: s.support_email, support_phone: s.support_phone,
          delivery_weekday: s.delivery_weekday, min_meals: s.min_meals, taxable: s.taxable,
          gst_rate: Number(s.gst_rate), qst_rate: Number(s.qst_rate), payment_mode: pay.MODE,
        },
        plans: this._plansOut(plans, priced, overrides).filter((p) => p.ready),
        zones: zones.map((z) => ({ ...z, delivery_fee: Number(z.delivery_fee) })),
        week: this._weekOut(week),
        menu: menu.map(({ kitchen_id, max_qty, ...m }) => m),
        topups: this._topupsOut(menu),
        // dishes shown on the landing page when no week is published yet
        showcase: menu.length ? [] : priced.slice(0, 24),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async zoneCheck(postal) {
    if (!POSTAL_RE.test(String(postal || '').trim())) return fail(400, 'Enter a valid postal code, e.g. H3B 1A7');
    const conn = await this.getReadConnection();
    try {
      const z = await this._zoneFor(conn, SHOP_ORG, postal);
      if (!z) return ok({ delivers: false, message: 'Sorry, we do not deliver to this postal code yet.' });
      return ok({ delivers: true, zone_name: z.zone_name, delivery_fee: Number(z.delivery_fee) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  _token(c, hub) {
    return signToken({ user_id: c.customer_id, org_id: c.org_id, branch_id: hub || '', user_type: 'S', user_name: c.full_name });
  }

  _customerOut(c) {
    return {
      customer_id: c.customer_id, email: c.email, full_name: c.full_name, phone: c.phone,
      address_line1: c.address_line1, address_line2: c.address_line2, city: c.city, postal_code: c.postal_code,
      zone_id: c.zone_id, delivery_notes: c.delivery_notes, diet_pref: c.diet_pref, allergies: c.allergies,
      card: c.card_last4 ? { brand: c.card_brand, last4: c.card_last4 } : null,
    };
  }

  _profileErrors(b, isNew) {
    if (isNew) {
      if (!EMAIL_RE.test(String(b.email || '').trim())) return 'Enter a valid e-mail address';
      if (!b.password || String(b.password).length < 8) return 'Password must be at least 8 characters';
    }
    if (!String(b.full_name || '').trim()) return 'Enter your name';
    if (!/^[\d\s()+-]{10,20}$/.test(String(b.phone || '').trim())) return 'Enter a valid phone number';
    if (!String(b.address_line1 || '').trim() || !String(b.city || '').trim()) return 'Enter your delivery address';
    if (!POSTAL_RE.test(String(b.postal_code || '').trim())) return 'Enter a valid postal code, e.g. H3B 1A7';
    return null;
  }

  _profileValues(b) {
    const pc = String(b.postal_code).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return {
      full_name: String(b.full_name).trim().slice(0, 150), phone: String(b.phone).trim().slice(0, 30),
      address_line1: String(b.address_line1).trim().slice(0, 200), address_line2: b.address_line2 ? String(b.address_line2).trim().slice(0, 200) : null,
      city: String(b.city).trim().slice(0, 100), postal_code: `${pc.slice(0, 3)} ${pc.slice(3)}`,
      delivery_notes: b.delivery_notes ? String(b.delivery_notes).slice(0, 500) : null,
      diet_pref: ['V', 'N'].includes(b.diet_pref) ? b.diet_pref : null,
      allergies: b.allergies ? String(b.allergies).slice(0, 300) : null,
    };
  }

  async signup(b) {
    const err = this._profileErrors(b || {}, true);
    if (err) return fail(400, err);
    const conn = await this.getWriteConnection();
    try {
      const zone = await this._zoneFor(conn, SHOP_ORG, b.postal_code);
      if (!zone) return fail(400, 'Sorry, we do not deliver to this postal code yet.');
      const email = String(b.email).trim().toLowerCase();
      const [exists] = await conn.query(`SELECT 1 FROM sub_customer WHERE org_id = ? AND email = ?`, [SHOP_ORG, email]);
      if (exists) return fail(409, 'An account with this e-mail already exists. Please log in.');
      const customer_id = await this._seq(conn, SHOP_ORG, 'SUBC', 'CU');
      const now = new Date();
      const c = { org_id: SHOP_ORG, customer_id, email, pwd: await hashPassword(b.password), ...this._profileValues(b), zone_id: zone.zone_id, status: 'A', created_date: now, updated_date: now };
      await conn.query(`INSERT INTO sub_customer SET ?`, [c]);
      const s = await this._settings(conn, SHOP_ORG);
      later(() => subMail.welcome(c.org_id, c));
      return ok({ token: this._token(c, s.hub_branch_id), customer: this._customerOut(c) });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async login(b) {
    const email = String((b && b.email) || '').trim().toLowerCase();
    const conn = await this.getReadConnection();
    try {
      const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND email = ?`, [SHOP_ORG, email]);
      if (!c || !(await verifyPassword(b.password, c.pwd))) return fail(401, 'E-mail or password is not correct');
      if (c.status !== 'A') return fail(401, 'This account is closed. Please contact us.');
      const s = await this._settings(conn, SHOP_ORG);
      return ok({ token: this._token(c, s.hub_branch_id), customer: this._customerOut(c) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  // ---------- customer (logged in, type S) ----------
  async _customer(conn, user) {
    const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [user.org_id, user.user_id]);
    return c;
  }

  async _activeSub(conn, org_id, customer_id) {
    const [s] = await conn.query(
      `SELECT * FROM sub_subscription WHERE org_id = ? AND customer_id = ? AND status IN ('A','P','N') ORDER BY created_date DESC LIMIT 1`, [org_id, customer_id]);
    return s || null;
  }

  /** A customer's plans that are running, paused or waiting for their first payment (oldest first). */
  async _subsOf(conn, org_id, customer_id) {
    return conn.query(`SELECT * FROM sub_subscription WHERE org_id = ? AND customer_id = ? AND status IN ('A','P','N') ORDER BY created_date, subscription_id`, [org_id, customer_id]);
  }

  /** The plan a request is about: body.subscription_id, or the only one. { sub } or { error } */
  async _subFor(conn, c, subscription_id) {
    const subs = await this._subsOf(conn, c.org_id, c.customer_id);
    if (subscription_id) {
      const sub = subs.find((s) => s.subscription_id === subscription_id);
      return sub ? { sub } : { error: 'Plan not found' };
    }
    if (!subs.length) return { error: 'Start a plan first' };
    if (subs.length > 1) return { error: 'Choose which plan' };
    return { sub: subs[0] };
  }

  /**
   * One delivery fee a week per customer: an order carries the fee unless another order of the same customer and week
   * (not skipped or cancelled) already does. Returns the zone to price with, or null for no fee.
   */
  async _feeZone(conn, org_id, customer_id, delivery_date, order_id, zone) {
    if (!zone) return null;
    const [o] = await conn.query(
      `SELECT order_id FROM sub_order WHERE org_id = ? AND customer_id = ? AND delivery_date = ? AND order_id <> ?
          AND status NOT IN ('S','X') AND delivery_fee > 0 LIMIT 1`, [org_id, customer_id, delivery_date, order_id || '']);
    return o ? null : zone;
  }

  /** After a plan's week changes (skipped, cancelled, ...), moves the delivery fee so the customer's open orders carry it once. */
  async _repriceWeek(conn, org_id, customer_id, delivery_date) {
    const open = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND customer_id = ? AND delivery_date = ? AND status IN ('O','F') ORDER BY order_id`,
      [org_id, customer_id, delivery_date]);
    if (!open.length) return;
    const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [org_id, customer_id]);
    const s = await this._settings(conn, org_id);
    const tp = await this._topupReady(conn);
    for (const o of open) {
      const zone = (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [org_id, o.zone_id || c.zone_id]))[0];
      const fz = await this._feeZone(conn, org_id, customer_id, delivery_date, o.order_id, zone);
      if (money(fz ? fz.delivery_fee : 0) === money(o.delivery_fee)) continue;
      const price = this._price(Number(o.subtotal), fz, s, { regular: o.regular_amount, promo: await this._promoRow(conn, org_id, o.promo_code), topups: tp ? Number(o.topup_amount || 0) : undefined });
      await conn.query(`UPDATE sub_order SET ?, updated_date = ? WHERE org_id = ? AND order_id = ?`, [price, new Date(), org_id, o.order_id]);
    }
  }

  async me(user) {
    const conn = await this.getReadConnection();
    try {
      const c = await this._customer(conn, user);
      if (!c) return fail(404, 'Account not found');
      const subs = await this._subsOf(conn, c.org_id, c.customer_id);
      const allPlans = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? ORDER BY sort_order`, [c.org_id]);
      const week = await this._openWeek(conn, c.org_id);
      const menu = week ? await this._menu(conn, c.org_id, ymd(week.delivery_date)) : [];
      const overrides = await this._overrides(conn, c.org_id);
      const plansOut = this._plansOut(allPlans, menu.length ? menu : await this._pricedDishes(conn, c.org_id), overrides);
      const plans = allPlans.filter((p) => p.status === 'A');
      const orders = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND customer_id = ? ORDER BY delivery_date DESC LIMIT 30`, [c.org_id, c.customer_id]);
      const items = await this._orderItems(conn, c.org_id, orders.map((o) => o.order_id));
      const payments = await conn.query(
        `SELECT order_id, amount, provider, status, card_brand, card_last4, receipt_url, failure_message, created_date
           FROM sub_payment WHERE org_id = ? AND customer_id = ? ORDER BY created_date DESC LIMIT 50`, [c.org_id, c.customer_id]);
      const zone = c.zone_id ? (await conn.query(`SELECT zone_name, delivery_fee FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [c.org_id, c.zone_id]))[0] : null;
      const s = await this._settings(conn, c.org_id);
      const subOut = (sub) => {
        const plan = plansOut.find((p) => p.plan_id === sub.plan_id) || null;
        return {
          subscription_id: sub.subscription_id, plan_id: sub.plan_id, plan_name: plan && plan.plan_name,
          meals_per_week: plan && plan.meals_per_week, plan,
          status: sub.status, paused_until: ymd(sub.paused_until), start_date: ymd(sub.start_date),
        };
      };
      // one delivery fee a week: already on one of this customer's orders for the open week?
      const wk = week ? ymd(week.delivery_date) : null;
      const feeCovered = !!wk && orders.some((o) => ymd(o.delivery_date) === wk && !['S', 'X'].includes(o.status) && Number(o.delivery_fee) > 0);
      return ok({
        customer: this._customerOut(c),
        zone: zone ? { zone_name: zone.zone_name, delivery_fee: Number(zone.delivery_fee) } : null,
        subscriptions: subs.map(subOut),
        subscription: subs.length ? subOut(subs[subs.length - 1]) : null, // latest - older screens
        week_fee_covered: feeCovered,
        plans: plansOut.filter((p) => p.ready && plans.some((x) => x.plan_id === p.plan_id)),
        week: this._weekOut(week),
        menu: menu.map(({ kitchen_id, max_qty, ...m }) => m),
        topups: this._topupsOut(menu),
        orders: orders.map((o) => this._orderOut(o, items[o.order_id])),
        payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
        tax: { taxable: s.taxable, gst_rate: Number(s.gst_rate), qst_rate: Number(s.qst_rate) },
        payment_mode: pay.MODE,
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async updateProfile(user, b) {
    const err = this._profileErrors(b || {}, false);
    if (err) return fail(400, err);
    const conn = await this.getWriteConnection();
    try {
      const zone = await this._zoneFor(conn, user.org_id, b.postal_code);
      if (!zone) return fail(400, 'Sorry, we do not deliver to this postal code yet.');
      const v = { ...this._profileValues(b), zone_id: zone.zone_id, updated_date: new Date() };
      await conn.query(`UPDATE sub_customer SET ? WHERE org_id = ? AND customer_id = ?`, [v, user.org_id, user.user_id]);
      // open orders not yet charged follow the new address
      const c = await this._customer(conn, user);
      await conn.query(`UPDATE sub_order SET ?, updated_date = ? WHERE org_id = ? AND customer_id = ? AND status IN ('O','P','F')`,
        [this._shipFrom(c), new Date(), user.org_id, user.user_id]);
      return ok({ message: 'Details saved', customer: this._customerOut(c) });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async changePassword(user, b) {
    if (!b || !b.new_password || String(b.new_password).length < 8) return fail(400, 'New password must be at least 8 characters');
    const conn = await this.getWriteConnection();
    try {
      const c = await this._customer(conn, user);
      if (!c || !(await verifyPassword(b.current_password, c.pwd))) return fail(400, 'Current password is not correct');
      await conn.query(`UPDATE sub_customer SET pwd = ?, updated_date = ? WHERE org_id = ? AND customer_id = ?`,
        [await hashPassword(b.new_password), new Date(), user.org_id, user.user_id]);
      return ok({ message: 'Password changed' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Opening week, editable? */
  async _editableWeek(conn, org_id, delivery_date) {
    const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [org_id, delivery_date]);
    if (!w || w.status !== 'P') return { error: 'This week is not open for orders' };
    if (moment.tz(wall(w.cutoff_at, 'YYYY-MM-DD HH:mm:ss'), TZ).isBefore(nowLocal())) return { error: 'The order cutoff for this week has passed' };
    return { week: w };
  }

  /**
   * First order of a plan - a new subscriber, another plan for a customer who has one, or a restart: creates the
   * subscription + this week's order and returns the payment page. A customer can have several plans; each is its own
   * subscription with its own weekly order. body: { plan_id, items:[{product_id, qty}], topups, promo_code,
   * subscription_id (optional - retry the first payment of that plan), success_url, cancel_url }
   */
  async start(user, b) {
    const conn = await this.getWriteConnection();
    try {
      await conn.begintransaction();
      const c = await this._customer(conn, user);
      const week = await this._openWeek(conn, user.org_id);
      if (!week) { await conn.rollback(); return fail(400, 'Ordering is closed right now. The next menu will be published soon.'); }
      const delivery_date = ymd(week.delivery_date);
      const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ? AND status = 'A'`, [user.org_id, b.plan_id]);
      if (!plan) { await conn.rollback(); return fail(400, 'Choose a plan'); }
      const menu = await this._menu(conn, user.org_id, delivery_date);
      const chk = this._checkItems(menu, plan, plan.meals_per_week, b.items, (await this._overrides(conn, user.org_id))[plan.plan_id]);
      if (chk.error) { await conn.rollback(); return fail(400, chk.error); }
      const tp = await this._topupReady(conn);
      let top = { list: [], amount: 0 };
      if (tp) {
        top = this._checkTopups(menu, b.topups, chk.items, plan);
        if (top.error) { await conn.rollback(); return fail(400, top.error); }
      } else if (Object.keys(qtyMap(b.topups)).length) { await conn.rollback(); return fail(400, 'Top-ups are not available right now. Please remove them and try again.'); }
      const zone = c.zone_id ? (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [c.org_id, c.zone_id]))[0] : null;
      if (!zone) { await conn.rollback(); return fail(400, 'Please add a delivery address we serve before ordering'); }
      const s = await this._settings(conn, user.org_id);
      const now = new Date();

      // which subscription: the one named, else an unpaid start of the same plan (checkout abandoned), else a new one
      const subs = await this._subsOf(conn, c.org_id, c.customer_id);
      let sub = b.subscription_id ? subs.find((x) => x.subscription_id === b.subscription_id) : subs.find((x) => x.status === 'N' && x.plan_id === plan.plan_id);
      if (b.subscription_id && !sub) { await conn.rollback(); return fail(404, 'Plan not found'); }
      if (!sub) {
        sub = { org_id: c.org_id, subscription_id: await this._seq(conn, c.org_id, 'SUBS', 'SB'), customer_id: c.customer_id, plan_id: plan.plan_id, status: 'N', start_date: delivery_date, created_date: now, updated_date: now };
        // N = not yet paid; becomes A with the first successful payment (so abandoned checkouts never renew)
        await conn.query(`INSERT INTO sub_subscription SET ?`, [sub]);
      } else if (sub.plan_id !== plan.plan_id || sub.status === 'P') {
        await conn.query(`UPDATE sub_subscription SET plan_id = ?, status = IF(status = 'N', 'N', 'A'), paused_until = NULL, updated_date = ? WHERE org_id = ? AND subscription_id = ?`, [plan.plan_id, now, c.org_id, sub.subscription_id]);
      }

      const [existing] = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND subscription_id = ? AND delivery_date = ?`, [c.org_id, sub.subscription_id, delivery_date]);
      if (existing && ['C', 'K', 'D'].includes(existing.status)) { await conn.rollback(); return fail(409, 'You already have a paid order for this delivery. Change its meals from your account.'); }
      let promo = null;
      if (b.promo_code) {
        const pc = await this._promoCheck(conn, c.org_id, b.promo_code, { customer_id: c.customer_id, subtotal: chk.subtotal, order_id: existing && existing.order_id });
        if (pc.error) { await conn.rollback(); return fail(400, pc.error); }
        promo = pc.promo;
      }
      const order_id = existing ? existing.order_id : await this._seq(conn, c.org_id, 'SUBO', 'SO');
      const feeZone = await this._feeZone(conn, c.org_id, c.customer_id, delivery_date, order_id, zone); // one delivery fee a week
      const price = this._price(chk.subtotal, feeZone, s, { regular: chk.regular, promo, topups: tp ? top.amount : undefined });
      const order = {
        org_id: c.org_id, order_id,
        customer_id: c.customer_id, subscription_id: sub.subscription_id, delivery_date, plan_id: plan.plan_id,
        meals: plan.meals_per_week, status: 'P', picked_by: 'C', ...price, ...this._shipFrom(c), updated_date: now,
      };
      if (existing) await conn.query(`UPDATE sub_order SET ? WHERE org_id = ? AND order_id = ?`, [order, c.org_id, order.order_id]);
      else await conn.query(`INSERT INTO sub_order SET ?`, [{ ...order, created_date: now }]);
      await this._writeItems(conn, c.org_id, order.order_id, [...chk.items, ...top.list]);

      const co = await pay.createCheckout({
        order, customer: c, description: `${plan.plan_name} – ${plan.meals_per_week} meals${top.list.length ? ' + top-ups' : ''}, delivery ${moment(delivery_date).format('ddd D MMM YYYY')}`,
        successUrl: `${b.success_url}${String(b.success_url).includes('?') ? '&' : '?'}order=${order.order_id}`, cancelUrl: b.cancel_url,
      });
      if (co.stripe_customer_id && co.stripe_customer_id !== c.stripe_customer_id) {
        await conn.query(`UPDATE sub_customer SET stripe_customer_id = ? WHERE org_id = ? AND customer_id = ?`, [co.stripe_customer_id, c.org_id, c.customer_id]);
      }
      await conn.query(`INSERT INTO sub_payment (org_id, order_id, customer_id, amount, provider, provider_ref, status, created_date) VALUES (?, ?, ?, ?, ?, ?, 'P', ?)`,
        [c.org_id, order.order_id, c.customer_id, order.total, pay.MODE, co.ref, now]);
      await conn.commit();
      return ok({ order_id: order.order_id, checkout_url: co.url, payment_mode: pay.MODE });
    } catch (e) {
      try { await conn.rollback(); } catch (x) {}
      throw e;
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async _activate(conn, org_id, order_id) {
    await conn.query(
      `UPDATE sub_subscription ss JOIN sub_order o ON o.org_id = ss.org_id AND o.subscription_id = ss.subscription_id
          SET ss.status = 'A', ss.updated_date = ? WHERE o.org_id = ? AND o.order_id = ? AND ss.status = 'N'`, [new Date(), org_id, order_id]);
  }

  /** Marks a checkout as paid (success page call, webhook, or admin). Idempotent. */
  async _markPaid(conn, ref, result) {
    const [p] = await conn.query(`SELECT * FROM sub_payment WHERE provider_ref = ? LIMIT 1`, [ref]);
    if (!p) return null;
    const now = new Date();
    if (p.status !== 'S') {
      await conn.query(`UPDATE sub_payment SET status = 'S', card_brand = ?, card_last4 = ?, receipt_url = ?, updated_date = ? WHERE payment_id = ?`,
        [result.brand, result.last4, result.receipt_url, now, p.payment_id]);
      await conn.query(`UPDATE sub_order SET status = 'C', updated_date = ? WHERE org_id = ? AND order_id = ? AND status IN ('O','P','F')`, [now, p.org_id, p.order_id]);
      await this._activate(conn, p.org_id, p.order_id);
      if (result.payment_method) {
        await conn.query(`UPDATE sub_customer SET stripe_payment_method = ?, card_brand = ?, card_last4 = ?, updated_date = ? WHERE org_id = ? AND customer_id = ?`,
          [result.payment_method, result.brand, result.last4, now, p.org_id, p.customer_id]);
      }
      later(() => subMail.orderConfirmed(p.org_id, p.order_id));
    }
    return p;
  }

  async confirmPayment(user, ref) {
    if (!ref) return fail(400, 'Missing payment reference');
    const conn = await this.getWriteConnection();
    try {
      const [p] = await conn.query(`SELECT * FROM sub_payment WHERE provider_ref = ? AND org_id = ? AND customer_id = ?`, [ref, user.org_id, user.user_id]);
      if (!p) return fail(404, 'Payment not found');
      if (p.status === 'S') return ok({ paid: true, order_id: p.order_id });
      const r = await pay.verifyCheckout(ref);
      if (!r.paid) return ok({ paid: false, order_id: p.order_id, message: 'Payment not completed yet' });
      await this._markPaid(conn, ref, r);
      return ok({ paid: true, order_id: p.order_id });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async stripeWebhook(rawBody, signature) {
    const event = pay.webhookEvent(rawBody, signature);
    if (event.type === 'checkout.session.completed' && event.data.object.mode === 'payment') {
      const conn = await this.getWriteConnection();
      try {
        await this._markPaid(conn, event.data.object.id, await pay.verifyCheckout(event.data.object.id));
      } finally {
        await this.releaseWriteConnection(conn);
      }
    }
    return { received: true };
  }

  /** Subscriber changes meals for an upcoming week (before cutoff). Creates the week's order if needed. */
  async saveMeals(user, b) {
    const conn = await this.getWriteConnection();
    try {
      await conn.begintransaction();
      const delivery_date = b.delivery_date;
      const ew = await this._editableWeek(conn, user.org_id, delivery_date);
      if (ew.error) { await conn.rollback(); return fail(400, ew.error); }
      const c = await this._customer(conn, user);
      const sf = await this._subFor(conn, c, b.subscription_id);
      if (sf.error) { await conn.rollback(); return fail(400, sf.error); }
      const { sub } = sf;
      const [existing] = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND subscription_id = ? AND delivery_date = ?`, [c.org_id, sub.subscription_id, delivery_date]);
      // the week keeps the plan it was ordered with (a plan change applies from the next week not ordered yet)
      const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ?`, [c.org_id, existing ? existing.plan_id : sub.plan_id]);
      const meals = existing ? existing.meals : plan.meals_per_week;
      const menu = await this._menu(conn, c.org_id, delivery_date);
      const chk = this._checkItems(menu, plan, meals, b.items, (await this._overrides(conn, c.org_id))[plan.plan_id]);
      if (chk.error) { await conn.rollback(); return fail(400, chk.error); }
      // top-ups: b.topups replaces them; without it the ones already added stay (less any dish now chosen as a meal)
      const tp = await this._topupReady(conn);
      let top = { list: [], amount: 0 };
      if (tp) {
        const prev = existing ? await this._orderTopups(conn, c.org_id, existing.order_id) : [];
        if (existing && existing.status === 'C') {
          if (Array.isArray(b.topups) && !sameQty(prev, b.topups)) { await conn.rollback(); return fail(400, 'This week is already paid - top-ups can no longer be changed. Please contact us.'); }
          top = { list: prev, amount: topupSum(prev) };
        } else if (Array.isArray(b.topups)) {
          top = this._checkTopups(menu, b.topups, chk.items, plan);
          if (top.error) { await conn.rollback(); return fail(400, top.error); }
        } else {
          const meal = new Set(chk.items.map((i) => i.product_id));
          const list = prev.filter((t) => !meal.has(t.product_id));
          top = { list, amount: topupSum(list) };
        }
      } else if (Object.keys(qtyMap(b.topups)).length) { await conn.rollback(); return fail(400, 'Top-ups are not available right now. Please remove them and try again.'); }
      const topups = tp ? top.amount : undefined;
      const now = new Date();
      const zone0 = (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [c.org_id, c.zone_id]))[0];
      const zone = await this._feeZone(conn, c.org_id, c.customer_id, delivery_date, existing ? existing.order_id : '', zone0); // one delivery fee a week
      const settings = await this._settings(conn, c.org_id);
      let order_id;
      if (existing) {
        if (['K', 'D', 'X'].includes(existing.status)) { await conn.rollback(); return fail(400, 'This order can no longer be changed'); }
        order_id = existing.order_id;
        if (existing.status === 'C') {
          // already paid: dishes can change as long as the new choice does not cost more than what was paid
          if (chk.subtotal > Number(existing.subtotal) + 0.001) {
            await conn.rollback();
            return fail(400, `This week is already paid (${money(existing.subtotal).toFixed(2)} before tax). Your new choice costs ${chk.subtotal.toFixed(2)} - please choose dishes that do not cost more, or contact us.`);
          }
          await conn.query(`UPDATE sub_order SET picked_by = 'C', regular_amount = GREATEST(?, subtotal), updated_date = ? WHERE org_id = ? AND order_id = ?`, [chk.regular, now, c.org_id, order_id]);
        } else {
          const status = existing.status === 'S' ? 'O' : existing.status; // un-skip by choosing meals
          const promo = await this._promoRow(conn, c.org_id, existing.promo_code); // a code already applied stays on the week
          await conn.query(`UPDATE sub_order SET ?, status = ?, picked_by = 'C', updated_date = ? WHERE org_id = ? AND order_id = ?`,
            [this._price(chk.subtotal, zone, settings, { regular: chk.regular, promo, topups }), status, now, c.org_id, order_id]);
        }
      } else {
        const price = this._price(chk.subtotal, zone, settings, { regular: chk.regular, topups });
        order_id = await this._seq(conn, c.org_id, 'SUBO', 'SO');
        await conn.query(`INSERT INTO sub_order SET ?`, [{
          org_id: c.org_id, order_id, customer_id: c.customer_id, subscription_id: sub.subscription_id, delivery_date,
          plan_id: plan.plan_id, meals: plan.meals_per_week, status: 'O', picked_by: 'C', ...price, ...this._shipFrom(c), created_date: now, updated_date: now,
        }]);
      }
      await this._writeItems(conn, c.org_id, order_id, [...chk.items, ...top.list]);
      await this._repriceWeek(conn, c.org_id, c.customer_id, delivery_date);
      await conn.commit();
      return ok({ message: 'Meals saved', order_id });
    } catch (e) {
      try { await conn.rollback(); } catch (x) {}
      throw e;
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Skip or un-skip a week (before cutoff). A paid order for that week is refunded by the admin. */
  async skipWeek(user, b) {
    const conn = await this.getWriteConnection();
    try {
      const ew = await this._editableWeek(conn, user.org_id, b.delivery_date);
      if (ew.error) return fail(400, ew.error);
      const c = await this._customer(conn, user);
      const sf = await this._subFor(conn, c, b.subscription_id);
      if (sf.error) return fail(400, sf.error === 'Start a plan first' ? 'No active plan' : sf.error);
      const { sub } = sf;
      const [o] = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND subscription_id = ? AND delivery_date = ?`, [c.org_id, sub.subscription_id, b.delivery_date]);
      const now = new Date();
      if (b.skip === false) {
        if (o && o.status === 'S') {
          await conn.query(`UPDATE sub_order SET status = 'O', updated_date = ? WHERE org_id = ? AND order_id = ?`, [now, c.org_id, o.order_id]);
          await this._repriceWeek(conn, c.org_id, c.customer_id, b.delivery_date);
        }
        return ok({ message: 'This week is back on' });
      }
      if (o && ['C', 'K', 'D'].includes(o.status)) return fail(400, 'This week is already paid. Please contact us to cancel it.');
      if (o) await conn.query(`UPDATE sub_order SET status = 'S', updated_date = ? WHERE org_id = ? AND order_id = ?`, [now, c.org_id, o.order_id]);
      else {
        const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ?`, [c.org_id, sub.plan_id]);
        await conn.query(`INSERT INTO sub_order SET ?`, [{
          org_id: c.org_id, order_id: await this._seq(conn, c.org_id, 'SUBO', 'SO'), customer_id: c.customer_id, subscription_id: sub.subscription_id,
          delivery_date: b.delivery_date, plan_id: plan.plan_id, meals: plan.meals_per_week, status: 'S', picked_by: 'C', ...this._shipFrom(c), created_date: now, updated_date: now,
        }]);
      }
      await this._repriceWeek(conn, c.org_id, c.customer_id, b.delivery_date); // the delivery fee moves to another plan's order
      return ok({ message: 'Week skipped – you will not be charged for it' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** pause {weeks}, resume, cancel {reason}, change_plan {plan_id} (applies from the next order created); subscription_id = which plan */
  async manageSubscription(user, b) {
    const conn = await this.getWriteConnection();
    try {
      const sf = await this._subFor(conn, { org_id: user.org_id, customer_id: user.user_id }, b.subscription_id);
      if (sf.error) return fail(400, sf.error === 'Start a plan first' ? 'No active plan' : sf.error);
      const { sub } = sf;
      const now = new Date();
      const set = (v) => conn.query(`UPDATE sub_subscription SET ?, updated_date = ? WHERE org_id = ? AND subscription_id = ?`, [v, now, user.org_id, sub.subscription_id]);
      if (sub.status === 'N' && ['pause', 'resume'].includes(b.action)) return fail(400, 'Please complete your first payment first');
      if (b.action === 'pause') {
        const weeks = Math.min(Math.max(parseInt(b.weeks, 10) || 1, 1), 12);
        const until = nowLocal().add(weeks, 'weeks').format('YYYY-MM-DD');
        await set({ status: 'P', paused_until: until });
        return ok({ message: `Paused until ${moment(until).format('D MMM YYYY')}` });
      }
      if (b.action === 'resume') { await set({ status: 'A', paused_until: null }); return ok({ message: 'Plan resumed' }); }
      if (b.action === 'cancel') {
        await set({ status: 'C', cancelled_date: now, cancel_reason: b.reason ? String(b.reason).slice(0, 300) : null });
        const weeks = await conn.query(`SELECT DISTINCT delivery_date FROM sub_order WHERE org_id = ? AND subscription_id = ? AND status IN ('O','P','F')`, [user.org_id, sub.subscription_id]);
        await conn.query(`UPDATE sub_order SET status = 'X', updated_date = ? WHERE org_id = ? AND subscription_id = ? AND status IN ('O','P','F')`, [now, user.org_id, sub.subscription_id]);
        for (const w of weeks) await this._repriceWeek(conn, user.org_id, user.user_id, ymd(w.delivery_date));
        later(() => subMail.cancelled(user.org_id, user.user_id, b.reason));
        return ok({ message: 'This plan is cancelled. Paid deliveries still arrive as planned.' });
      }
      if (b.action === 'change_plan') {
        const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ? AND status = 'A'`, [user.org_id, b.plan_id]);
        if (!plan) return fail(400, 'Choose a plan');
        await set({ plan_id: plan.plan_id });
        return ok({ message: `Changed to ${plan.plan_name}. It applies from the next week you have not ordered yet.` });
      }
      return fail(400, 'Unknown action');
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async cardSetup(user, b) {
    const conn = await this.getWriteConnection();
    try {
      const c = await this._customer(conn, user);
      const r = await pay.createCardSetup({ customer: c, successUrl: b.success_url, cancelUrl: b.cancel_url });
      if (r.stripe_customer_id && r.stripe_customer_id !== c.stripe_customer_id) {
        await conn.query(`UPDATE sub_customer SET stripe_customer_id = ? WHERE org_id = ? AND customer_id = ?`, [r.stripe_customer_id, c.org_id, c.customer_id]);
      }
      return ok({ url: r.url });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async cardConfirm(user, ref) {
    const r = await pay.verifyCardSetup(ref);
    if (!r.ok) return fail(400, 'The card was not saved');
    const conn = await this.getWriteConnection();
    try {
      await conn.query(`UPDATE sub_customer SET stripe_payment_method = ?, card_brand = ?, card_last4 = ?, updated_date = ? WHERE org_id = ? AND customer_id = ?`,
        [r.payment_method, r.brand, r.last4, new Date(), user.org_id, user.user_id]);
      return ok({ message: 'Card updated', card: { brand: r.brand, last4: r.last4 } });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /**
   * Checkout preview of a discount code. body: { code, plan_id, items:[{product_id, qty}] } (this week's open menu).
   * Returns the code and the bill with it, or a 400 with the reason it cannot be used.
   */
  async promoPreview(user, b) {
    const conn = await this.getReadConnection();
    try {
      const c = await this._customer(conn, user);
      const week = await this._openWeek(conn, user.org_id);
      if (!week) return fail(400, 'Ordering is closed right now');
      const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ? AND status = 'A'`, [user.org_id, b.plan_id]);
      if (!plan) return fail(400, 'Choose a plan');
      const chk = this._checkItems(await this._menu(conn, user.org_id, ymd(week.delivery_date)), plan, plan.meals_per_week, b.items, (await this._overrides(conn, user.org_id))[plan.plan_id]);
      if (chk.error) return fail(400, chk.error);
      const [existing] = b.subscription_id
        ? await conn.query(`SELECT order_id FROM sub_order WHERE org_id = ? AND subscription_id = ? AND delivery_date = ?`, [c.org_id, b.subscription_id, ymd(week.delivery_date)]) : [];
      const pc = await this._promoCheck(conn, c.org_id, b.code, { customer_id: c.customer_id, subtotal: chk.subtotal, order_id: existing && existing.order_id });
      if (pc.error) return fail(400, pc.error);
      const zone = c.zone_id ? (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [c.org_id, c.zone_id]))[0] : null;
      const s = await this._settings(conn, c.org_id);
      return ok({ message: `${pc.promo.promo_code} applied`, promo: this._promoOut(pc.promo, chk.subtotal), price: this._price(chk.subtotal, zone, s, { regular: chk.regular, promo: pc.promo }) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /** Apply (or remove, code empty) a discount code on an upcoming week not paid yet. body: { delivery_date, code } */
  async applyPromo(user, b) {
    const conn = await this.getWriteConnection();
    try {
      const ew = await this._editableWeek(conn, user.org_id, b.delivery_date);
      if (ew.error) return fail(400, ew.error);
      const c = await this._customer(conn, user);
      const sf = await this._subFor(conn, c, b.subscription_id);
      if (sf.error) return fail(400, sf.error);
      const [o] = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND subscription_id = ? AND delivery_date = ?`, [c.org_id, sf.sub.subscription_id, b.delivery_date]);
      if (!o || !['O', 'F'].includes(o.status)) {
        return fail(400, o && ['C', 'K', 'D'].includes(o.status) ? 'This week is already paid - a code can only be used on a week not paid yet' : 'Choose your meals for this week first, then apply the code');
      }
      let promo = null;
      if (cleanCode(b.code)) {
        const pc = await this._promoCheck(conn, c.org_id, b.code, { customer_id: c.customer_id, subtotal: Number(o.subtotal), order_id: o.order_id });
        if (pc.error) return fail(400, pc.error);
        promo = pc.promo;
      }
      const zone = Number(o.delivery_fee) > 0 ? (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [c.org_id, o.zone_id || c.zone_id]))[0] : null; // fee stays where it is
      const s = await this._settings(conn, c.org_id);
      const price = this._price(Number(o.subtotal), zone, s, { regular: o.regular_amount, promo, topups: (await this._topupReady(conn)) ? Number(o.topup_amount || 0) : undefined });
      await conn.query(`UPDATE sub_order SET ?, updated_date = ? WHERE org_id = ? AND order_id = ?`, [price, new Date(), c.org_id, o.order_id]);
      return ok({ message: promo ? `${promo.promo_code} applied - you save ${price.promo_discount.toFixed(2)} this week` : 'Discount code removed', price });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  // ---------- admin ----------
  async getSettings(org_id) {
    const conn = await this.getReadConnection();
    try {
      const s = await this._settings(conn, org_id);
      const branches = await conn.query(`SELECT branch_id, branch_name, branch_type FROM branch_master WHERE org_id = ? ORDER BY branch_name`, [org_id]);
      return ok({ settings: { ...s, gst_rate: Number(s.gst_rate), qst_rate: Number(s.qst_rate) }, branches, payment_mode: pay.MODE });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async saveSettings(user, b) {
    const v = {
      hub_branch_id: b.hub_branch_id || null,
      delivery_weekday: Math.min(Math.max(parseInt(b.delivery_weekday, 10) || 0, 0), 6),
      cutoff_days_before: Math.min(Math.max(parseInt(b.cutoff_days_before, 10) || 0, 0), 6),
      cutoff_time: /^\d{2}:\d{2}$/.test(b.cutoff_time || '') ? b.cutoff_time : '23:59',
      gst_rate: Number(b.gst_rate) || 0, qst_rate: Number(b.qst_rate) || 0, taxable: b.taxable === 'N' ? 'N' : 'Y',
      min_meals: Math.max(parseInt(b.min_meals, 10) || 1, 1),
      shop_name: b.shop_name ? String(b.shop_name).slice(0, 100) : null,
      support_email: b.support_email ? String(b.support_email).slice(0, 100) : null,
      support_phone: b.support_phone ? String(b.support_phone).slice(0, 30) : null,
      updated_by: user.user_id, updated_date: new Date(),
    };
    const conn = await this.getWriteConnection();
    try {
      await conn.query(`INSERT INTO sub_settings SET ? ON DUPLICATE KEY UPDATE ?`, [{ org_id: user.org_id, ...v }, v]);
      return ok({ message: 'Settings saved' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async listPlans(org_id) {
    const conn = await this.getReadConnection();
    try {
      const rows = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? ORDER BY sort_order, meals_per_week`, [org_id]);
      const overrides = await this._overrides(conn, org_id);
      const shown = this._plansOut(rows, await this._pricedDishes(conn, org_id), overrides);
      return ok({
        plans: rows.map((p) => {
          const x = shown.find((y) => y.plan_id === p.plan_id);
          return { ...p, price: Number(p.price), offer_price: x.fixed ? weeklyPrice(p) : null, fixed: x.fixed, ready: x.ready, discount_pct: Number(p.discount_pct), overrides: overrides[p.plan_id] || {}, from_price: x.from_price, from_per_meal: x.from_per_meal, dishes: x.dishes };
        }),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async savePlan(user, b) {
    const id = String(b.plan_id || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!id) return fail(400, 'Plan code is required');
    if (!String(b.plan_name || '').trim()) return fail(400, 'Plan name is required');
    const meals = parseInt(b.meals_per_week, 10);
    if (!(meals > 0 && meals <= 60)) return fail(400, 'Meals per week must be between 1 and 60');
    if (!PLAN_TYPE[b.plan_type]) return fail(400, 'Choose the plan type: Veg Curry, Non-Veg Curry, Mix Curry or Combo');
    const pct = Number(b.discount_pct || 0); // Combo: off each dish's regular price; Veg / Non-Veg: off the weekly price
    if (!(pct >= 0 && pct <= 90)) return fail(400, 'Discount must be between 0 and 90 %');
    const fixed = isFixed(b);
    const weekly = fixed ? Number(b.price) : 0;
    if (fixed && !(weekly > 0 && weekly < 10000)) return fail(400, 'Enter the weekly price of the plan, e.g. 50.00');
    const maxCostly = b.max_costly === '' || b.max_costly === null || b.max_costly === undefined ? null : parseInt(b.max_costly, 10);
    if (maxCostly !== null && !(maxCostly >= 0 && maxCostly <= meals)) return fail(400, `Premium dishes allowed must be between 0 and ${meals} (leave empty for no limit)`);
    const overrides = !fixed && Array.isArray(b.overrides) ? b.overrides.filter((o) => o && o.product_id && o.discount_pct !== '' && o.discount_pct !== null && o.discount_pct !== undefined) : [];
    const badOv = overrides.find((o) => !(Number(o.discount_pct) >= 0 && Number(o.discount_pct) <= 90));
    if (badOv) return fail(400, 'Dish discounts must be between 0 and 90 %');
    const v = {
      plan_name: String(b.plan_name).trim().slice(0, 100), plan_type: b.plan_type, meals_per_week: meals, price: money(weekly), discount_pct: pct, max_costly: maxCostly,
      description: b.description ? String(b.description).slice(0, 500) : null, sort_order: parseInt(b.sort_order, 10) || 0,
      offer_label: pct > 0 && b.offer_label ? String(b.offer_label).trim().slice(0, 60) || null : null,
      status: b.status === 'I' ? 'I' : 'A', updated_by: user.user_id, updated_date: new Date(),
    };
    const conn = await this.getWriteConnection();
    try {
      await conn.begintransaction();
      await conn.query(`INSERT INTO sub_plan SET ? ON DUPLICATE KEY UPDATE ?`,
        [{ org_id: user.org_id, plan_id: id, ...v, created_by: user.user_id, created_date: new Date() }, v]);
      await conn.query(`DELETE FROM sub_plan_discount WHERE org_id = ? AND plan_id = ?`, [user.org_id, id]);
      for (const o of overrides) {
        await conn.query(`INSERT INTO sub_plan_discount (org_id, plan_id, product_id, discount_pct) VALUES (?, ?, ?, ?)`, [user.org_id, id, o.product_id, Number(o.discount_pct)]);
      }
      await conn.commit();
      return ok({ message: 'Plan saved' });
    } catch (e) {
      try { await conn.rollback(); } catch (x) {}
      throw e;
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async listZones(org_id) {
    const conn = await this.getReadConnection();
    try {
      const rows = await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? ORDER BY sort_order, zone_name`, [org_id]);
      return ok({ zones: rows.map((z) => ({ ...z, delivery_fee: Number(z.delivery_fee) })) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async saveZone(user, b) {
    const id = String(b.zone_id || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!id) return fail(400, 'Zone code is required');
    if (!String(b.zone_name || '').trim()) return fail(400, 'Zone name is required');
    const prefixes = String(b.postal_prefixes || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
    if (!prefixes.length) return fail(400, 'Add at least one postal code start, e.g. H3B');
    const bad = prefixes.find((p) => !/^[A-Z](\d([A-Z])?)?$/.test(p));
    if (bad) return fail(400, `"${bad}" is not a postal code start (use 1-3 characters like H, H3 or H3B)`);
    const v = {
      zone_name: String(b.zone_name).trim().slice(0, 100), postal_prefixes: prefixes.join(','),
      delivery_fee: money(b.delivery_fee || 0), status: b.status === 'I' ? 'I' : 'A', sort_order: parseInt(b.sort_order, 10) || 0,
      updated_by: user.user_id, updated_date: new Date(),
    };
    const conn = await this.getWriteConnection();
    try {
      await conn.query(`INSERT INTO sub_zone SET ? ON DUPLICATE KEY UPDATE ?`,
        [{ org_id: user.org_id, zone_id: id, ...v, created_by: user.user_id, created_date: new Date() }, v]);
      return ok({ message: 'Zone saved' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Products with their online-menu details (description, diet, allergens, photo). */
  async listDishes(org_id) {
    const conn = await this.getReadConnection();
    try {
      const rows = await conn.query(
        `SELECT product_id, MAX(product_name) AS product_name, MAX(uom) AS uom, MAX(short_code) AS short_code,
                MAX(COALESCE(producing_branch_id, branch_id)) AS kitchen_id, MAX(sub_description) AS description,
                MAX(sub_diet) AS diet, MAX(sub_allergens) AS allergens, MAX(sub_image_url) AS image_url,
                MAX(sub_enabled) AS sub_enabled, MAX(sub_price) AS price, MAX(sub_kind) AS kind, MAX(sub_costly) AS costly,
                MAX(sub_discount_pct) AS dish_discount
                ${(await this._topupReady(conn)) ? ', MAX(sub_topup) AS topup, MAX(sub_topup_from) AS topup_from, MAX(sub_topup_until) AS topup_until' : ''}
                , ${COMBO_SQL} AS combo
           FROM product_master p WHERE org_id = ? GROUP BY product_id ORDER BY product_name`, [org_id]);
      // default discount of each plan type = the discount most of its plans use
      const plans = await conn.query(`SELECT plan_type, discount_pct, COUNT(*) AS n FROM sub_plan WHERE org_id = ? AND status = 'A' GROUP BY plan_type, discount_pct ORDER BY n DESC`, [org_id]);
      const defaults = {};
      plans.forEach((p) => { if (defaults[p.plan_type] === undefined) defaults[p.plan_type] = Number(p.discount_pct); });
      return ok({
        defaults,
        topup_ready: await this._topupReady(conn),
        dishes: rows.map((r) => ({
          ...r, price: r.price === null ? null : Number(r.price), dish_discount: pctOrNull(r.dish_discount), kind: r.kind || 'C', costly: r.costly || 'N',
          topup: r.topup || 'N', topup_from: ymd(r.topup_from), topup_until: ymd(r.topup_until), combo: Number(r.combo) ? 1 : 0,
        })),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /**
   * Top-ups screen: every online dish (and any still switched on) with its top-up switch, dates, size, French name,
   * whether it is on the open week's menu and whether customers see it today; plus the last changes.
   */
  async listTopups(org_id) {
    const conn = await this.getReadConnection();
    try {
      if (!(await this._topupReady(conn))) return ok({ ready: false, items: [], log: [] });
      const today = nowLocal().format('YYYY-MM-DD');
      const week = await this._openWeek(conn, org_id);
      const onMenu = new Set(week ? (await conn.query(`SELECT product_id FROM sub_menu_item WHERE org_id = ? AND delivery_date = ?`, [org_id, ymd(week.delivery_date)])).map((r) => r.product_id) : []);
      const rows = await conn.query(
        `SELECT product_id, MAX(product_name) AS name, MAX(sub_diet) AS diet, MAX(sub_price) AS price, MAX(sub_image_url) AS image_url,
                MAX(sub_enabled) AS online, MAX(sub_topup) AS topup, MAX(sub_topup_from) AS topup_from, MAX(sub_topup_until) AS topup_until,
                MAX(sub_size) AS size, MAX(sub_size_fr) AS size_fr, MAX(sub_name_fr) AS name_fr
           FROM product_master WHERE org_id = ? GROUP BY product_id HAVING MAX(sub_enabled) = 'Y' OR MAX(sub_topup) = 'Y' ORDER BY name`, [org_id]);
      const items = rows.map((r) => {
        const it = { ...r, price: r.price === null ? null : Number(r.price), topup: r.topup || 'N', topup_from: ymd(r.topup_from), topup_until: ymd(r.topup_until), on_menu: onMenu.has(r.product_id) };
        // why a ticked dish is or is not shown to customers today
        it.state = it.topup !== 'Y' ? 'off'
          : it.online !== 'Y' ? 'not_online'
            : !(it.price > 0) ? 'no_price'
              : it.topup_from && it.topup_from > today ? 'not_started'
                : it.topup_until && it.topup_until < today ? 'ended'
                  : !week ? 'no_week' : !it.on_menu ? 'not_on_menu' : 'showing';
        return it;
      });
      const log = await conn.query(`SELECT product_name, change_text, changed_by, changed_by_name, changed_date FROM sub_topup_log WHERE org_id = ? ORDER BY changed_date DESC, log_id DESC LIMIT 100`, [org_id]);
      return ok({ ready: true, today, week: this._weekOut(week), items, log: log.map((l) => ({ ...l, changed_date: moment.utc(l.changed_date).tz(TZ).format('YYYY-MM-DD HH:mm') })) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /**
   * Saves top-up changes in one go and logs each with the staff member's name.
   * body: { changes:[{ product_id, topup:'Y'|'N', topup_from, topup_until, size, size_fr, name_fr }] } - fields left out stay as they are.
   */
  async saveTopups(user, b) {
    const changes = (b && Array.isArray(b.changes) ? b.changes : []).filter((c) => c && c.product_id);
    if (!changes.length) return fail(400, 'Nothing to save');
    if (changes.length > 500) return fail(400, 'Too many changes at once');
    const conn = await this.getWriteConnection();
    try {
      if (!(await this._topupReady(conn))) return fail(503, 'Top-ups need a database update first (migration 020). Please ask IT to run it.');
      const dateOf = (v) => (v === '' || v === null ? null : v);
      for (const c of changes) {
        for (const k of ['topup_from', 'topup_until']) {
          if (c[k] !== undefined && dateOf(c[k]) !== null && !(DATE_RE.test(c[k]) && moment(c[k], 'YYYY-MM-DD', true).isValid())) return fail(400, 'Dates must be like 2027-01-31');
        }
      }
      await conn.begintransaction();
      const now = new Date();
      let saved = 0;
      for (const c of changes) {
        const [cur] = await conn.query(
          `SELECT MAX(product_name) AS name, MAX(sub_topup) AS topup, MAX(sub_topup_from) AS topup_from, MAX(sub_topup_until) AS topup_until,
                  MAX(sub_size) AS size, MAX(sub_size_fr) AS size_fr, MAX(sub_name_fr) AS name_fr, COUNT(*) AS n
             FROM product_master WHERE org_id = ? AND product_id = ?`, [user.org_id, c.product_id]);
        if (!cur || !Number(cur.n)) { await conn.rollback(); return fail(404, `Product ${c.product_id} not found`); }
        const was = { topup: cur.topup || 'N', topup_from: ymd(cur.topup_from), topup_until: ymd(cur.topup_until), size: cur.size || null, size_fr: cur.size_fr || null, name_fr: cur.name_fr || null };
        const next = { ...was };
        if (c.topup !== undefined) next.topup = c.topup === 'Y' ? 'Y' : 'N';
        if (c.topup_from !== undefined) next.topup_from = dateOf(c.topup_from);
        if (c.topup_until !== undefined) next.topup_until = dateOf(c.topup_until);
        for (const [k, len] of [['size', 40], ['size_fr', 40], ['name_fr', 150]]) {
          if (c[k] !== undefined) next[k] = String(c[k] || '').trim().slice(0, len) || null;
        }
        if (next.topup_from && next.topup_until && next.topup_until < next.topup_from) {
          await conn.rollback();
          return fail(400, `${title(cur.name)}: "Show until" must be on or after "Show from"`);
        }
        const said = [];
        if (next.topup !== was.topup) said.push(next.topup === 'Y' ? 'switched on' : 'switched off');
        if (next.topup_from !== was.topup_from) said.push(`show from ${next.topup_from || '(no date)'}`);
        if (next.topup_until !== was.topup_until) said.push(`show until ${next.topup_until || '(no date)'}`);
        if (next.size !== was.size) said.push(`size "${next.size || ''}"`);
        if (next.size_fr !== was.size_fr) said.push(`French size "${next.size_fr || ''}"`);
        if (next.name_fr !== was.name_fr) said.push(`French name "${next.name_fr || ''}"`);
        if (!said.length) continue;
        await conn.query(
          `UPDATE product_master SET sub_topup = ?, sub_topup_from = ?, sub_topup_until = ?, sub_size = ?, sub_size_fr = ?, sub_name_fr = ?, updated_by = ?, updated_date = ?
            WHERE org_id = ? AND product_id = ?`,
          [next.topup, next.topup_from, next.topup_until, next.size, next.size_fr, next.name_fr, user.user_id, now, user.org_id, c.product_id]);
        await conn.query(
          `INSERT INTO sub_topup_log (org_id, product_id, product_name, change_text, changed_by, changed_by_name, changed_date) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [user.org_id, c.product_id, cur.name, `Top-up ${said.join(', ')}`.slice(0, 500), user.user_id, user.user_name || null, now]);
        saved++;
      }
      await conn.commit();
      return ok({ message: saved ? `Saved ${saved} change${saved === 1 ? '' : 's'}` : 'No changes to save', saved });
    } catch (e) {
      try { await conn.rollback(); } catch (x) {}
      throw e;
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async saveDish(user, b) {
    if (!b.product_id) return fail(400, 'product_id is required');
    if (b.image_url && !/^https?:\/\//i.test(b.image_url)) return fail(400, 'Photo link must start with http:// or https://');
    const price = b.price === '' || b.price === null || b.price === undefined ? null : Number(b.price);
    if (price !== null && !(price >= 0 && price < 1000)) return fail(400, 'Enter a price like 15.99 (or leave it empty)');
    const conn = await this.getWriteConnection();
    try {
      const r = await conn.query(
        `UPDATE product_master SET sub_description = ?, sub_diet = ?, sub_allergens = ?, sub_image_url = ?, sub_price = ?, sub_kind = ?, sub_costly = ?, updated_by = ?, updated_date = ?
          WHERE org_id = ? AND product_id = ?`,
        [b.description ? String(b.description).slice(0, 500) : null, ['V', 'N', 'E'].includes(b.diet) ? b.diet : null,
          b.allergens ? String(b.allergens).slice(0, 200) : null, b.image_url ? String(b.image_url).slice(0, 500) : null,
          price === null ? null : money(price), b.kind === 'M' ? 'M' : 'C', b.costly === 'Y' ? 'Y' : 'N',
          user.user_id, new Date(), user.org_id, b.product_id]);
      if (!r.affectedRows) return fail(404, 'Product not found');
      return ok({ message: 'Dish details saved' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Quick edit from the Dish prices list: any of sub_enabled, price, dish_discount, costly (others unchanged). */
  async saveDishPricing(user, b) {
    if (!b.product_id) return fail(400, 'product_id is required');
    const set = [];
    const args = [];
    if (b.sub_enabled !== undefined) { set.push('sub_enabled = ?'); args.push(b.sub_enabled === 'Y' ? 'Y' : 'N'); }
    if (b.price !== undefined) {
      const price = pctOrNull(b.price);
      if (price !== null && !(price >= 0 && price < 1000)) return fail(400, 'Enter a price like 15.99 (or leave it empty)');
      set.push('sub_price = ?'); args.push(price === null ? null : money(price));
    }
    if (b.dish_discount !== undefined) {
      const pct = pctOrNull(b.dish_discount);
      if (pct !== null && !(pct >= 0 && pct <= 90)) return fail(400, 'Discount must be between 0 and 90 % (empty = plan default)');
      set.push('sub_discount_pct = ?'); args.push(pct);
    }
    if (b.costly !== undefined) { set.push('sub_costly = ?'); args.push(b.costly === 'Y' ? 'Y' : 'N'); }
    if (b.diet !== undefined) { set.push('sub_diet = ?'); args.push(['V', 'N', 'E'].includes(b.diet) ? b.diet : null); }
    if (!set.length) return fail(400, 'Nothing to change');
    const conn = await this.getWriteConnection();
    try {
      const r = await conn.query(`UPDATE product_master SET ${set.join(', ')}, updated_by = ?, updated_date = ? WHERE org_id = ? AND product_id = ?`,
        [...args, user.user_id, new Date(), user.org_id, b.product_id]);
      if (!r.affectedRows) return fail(404, 'Product not found');
      return ok({ message: 'Saved' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Default discount for every plan of a type: body { V: 25, N: 25, C: 0, M: 10 } (any of them). */
  async savePlanDefaults(user, b) {
    const conn = await this.getWriteConnection();
    try {
      let n = 0;
      for (const t of ['V', 'N', 'C', 'M']) {
        const pct = pctOrNull(b[t]);
        if (pct === null) continue;
        if (!(pct >= 0 && pct <= 90)) return fail(400, 'Discount must be between 0 and 90 %');
        const r = await conn.query(`UPDATE sub_plan SET discount_pct = ?, updated_by = ?, updated_date = ? WHERE org_id = ? AND plan_type = ?`, [pct, user.user_id, new Date(), user.org_id, t]);
        n += r.affectedRows;
      }
      return ok({ message: `Default discount saved (${n} plan${n === 1 ? '' : 's'} updated)` });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /**
   * Dish prices from a price list (e.g. the Veg / Non Veg / Combo sheets). body: { rows:[{name, price, kind, diet, product_id?}],
   * preview (default true), discounts: { V: 25, N: 25 } (optional - sets the discount of all Veg / Non-Veg plans) }.
   * Matches each name to a product (exact, then contained, then most words in common); product_id in a row overrides.
   */
  async importDishPrices(user, b) {
    const rows = Array.isArray(b.rows) ? b.rows.filter((r) => r && String(r.name || '').trim()) : [];
    if (!rows.length) return fail(400, 'The file has no dish rows');
    if (rows.length > 500) return fail(400, 'At most 500 dishes per file');
    const preview = b.preview !== false;
    const SYN = [[/PAROTTA|PARATHA|PAROTA/g, 'PAROTA'], [/CHAPPATHI|CHAPATHI|CHAPATI|CHAPPATI/g, 'CHAPATI'], [/BRIYANI|BIRIYANI/g, 'BIRYANI'], [/CHILLI|CHILI|CHILLY/g, 'CHILLY'], [/RAITA|RAITHA/g, 'RAITA']];
    const norm = (x) => { let t = String(x || '').toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9]+/g, ' ').replace(/\b(WITH|AND|PCS?|PIECES?)\b/g, ' '); SYN.forEach(([re, to]) => { t = t.replace(re, to); }); return t.replace(/\s+/g, ' ').trim(); };
    const words = (x) => new Set(norm(x).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w)));
    const conn = preview ? await this.getReadConnection() : await this.getWriteConnection();
    try {
      const products = await conn.query(
        `SELECT product_id, MAX(product_name) AS name, MAX(sub_price) AS price, MAX(sub_kind) AS kind, MAX(sub_diet) AS diet, MAX(sub_enabled) AS enabled
           FROM product_master WHERE org_id = ? GROUP BY product_id`, [user.org_id]);
      const byId = Object.fromEntries(products.map((p) => [p.product_id, p]));
      const plan = rows.map((r) => {
        let match = r.product_id && byId[r.product_id] ? { p: byId[r.product_id], how: 'chosen' } : null;
        const n = norm(r.name);
        if (!match) { const p = products.find((x) => norm(x.name) === n); if (p) match = { p, how: 'same name' }; }
        if (!match) {
          const c = products.filter((x) => norm(x.name).includes(n) || (norm(x.name).length > 5 && n.includes(norm(x.name))));
          if (c.length === 1) match = { p: c[0], how: 'name contains' };
        }
        const w = words(r.name);
        const scored = products.map((x) => { const v = words(x.name); const common = [...w].filter((t) => v.has(t)).length; return { p: x, score: common / Math.max(w.size, v.size, 1) }; })
          .filter((x) => x.score > 0).sort((a, z) => z.score - a.score);
        if (!match && scored.length && scored[0].score >= 0.75 && (!scored[1] || scored[1].score < scored[0].score)) match = { p: scored[0].p, how: 'similar name' };
        const price = r.price === '' || r.price === null || r.price === undefined || isNaN(Number(r.price)) ? null : money(r.price);
        return {
          name: String(r.name).trim(), price, kind: r.kind === 'M' ? 'M' : 'C', diet: ['V', 'N', 'E'].includes(r.diet) ? r.diet : null,
          product_id: match ? match.p.product_id : null, product_name: match ? match.p.name : null, how: match ? match.how : null,
          old_price: match && match.p.price !== null ? Number(match.p.price) : null,
          suggestions: match ? [] : scored.slice(0, 3).map((x) => ({ product_id: x.p.product_id, name: x.p.name })),
        };
      });
      const matched = plan.filter((x) => x.product_id);
      if (preview) return ok({ rows: plan, matched: matched.length, unmatched: plan.length - matched.length });
      await conn.begintransaction();
      const now = new Date();
      for (const x of matched) {
        await conn.query(
          `UPDATE product_master SET sub_price = COALESCE(?, sub_price), sub_kind = ?, sub_diet = COALESCE(?, sub_diet), sub_enabled = 'Y', updated_by = ?, updated_date = ?
            WHERE org_id = ? AND product_id = ?`, [x.price, x.kind, x.diet, user.user_id, now, user.org_id, x.product_id]);
      }
      const d = b.discounts || {};
      for (const t of ['V', 'N', 'C']) {
        if (d[t] !== undefined && d[t] !== null && d[t] !== '' && Number(d[t]) >= 0 && Number(d[t]) <= 90) {
          await conn.query(`UPDATE sub_plan SET discount_pct = ?, updated_by = ?, updated_date = ? WHERE org_id = ? AND plan_type = ?`, [Number(d[t]), user.user_id, now, user.org_id, t]);
        }
      }
      await conn.commit();
      return ok({ message: `${matched.length} dish${matched.length === 1 ? '' : 'es'} updated${plan.length - matched.length ? `, ${plan.length - matched.length} not matched (not changed)` : ''}` });
    } catch (e) {
      if (!preview) { try { await conn.rollback(); } catch (x) {} }
      throw e;
    } finally {
      if (preview) await this.releaseReadConnection(conn); else await this.releaseWriteConnection(conn);
    }
  }

  /**
   * Staff home status: the next delivery's menu (published? cutoff), its orders, cutoff / kitchen / delivery steps due,
   * failed payments, active subscribers and setup gaps (plans without a weekly price, online dishes without price / diet).
   */
  async summary(org_id) {
    const conn = await this.getReadConnection();
    try {
      const s = await this._settings(conn, org_id);
      const now = nowLocal();
      const nowStr = now.format('YYYY-MM-DD HH:mm:ss');
      const today = now.format('YYYY-MM-DD');
      // next delivery date whose cutoff has not passed
      let next = null;
      const d = now.clone().startOf('day');
      for (let i = 0; i < 21 && !next; i++) {
        if (d.day() === Number(s.delivery_weekday) && this._cutoffFor(d.format('YYYY-MM-DD'), s).isAfter(now)) next = d.format('YYYY-MM-DD');
        d.add(1, 'day');
      }
      const weeks = await conn.query(`SELECT delivery_date, status, cutoff_at FROM sub_menu_week WHERE org_id = ? AND delivery_date >= ? ORDER BY delivery_date`, [org_id, moment(today).subtract(7, 'days').format('YYYY-MM-DD')]);
      const W = weeks.map((w) => ({ delivery_date: ymd(w.delivery_date), status: w.status, cutoff_at: wall(w.cutoff_at) }));
      const open = W.find((w) => w.status === 'P' && w.cutoff_at > nowStr.slice(0, 16)) || null;
      const nextWeek = next ? W.find((w) => w.delivery_date === next) : null;
      const menu = {
        delivery_date: open ? open.delivery_date : next,
        published: !!open,
        cutoff_at: open ? open.cutoff_at : next ? this._cutoffFor(next, s).format('YYYY-MM-DD HH:mm') : null,
        draft: !open && !!nextWeek && nextWeek.status === 'D',
      };
      menu.hours_to_cutoff = menu.cutoff_at ? Math.round(moment.tz(menu.cutoff_at, 'YYYY-MM-DD HH:mm', TZ).diff(now, 'hours', true)) : null;
      let orders = null;
      if (open) {
        const rows = await conn.query(`SELECT status, COUNT(*) AS n, COALESCE(SUM(meals), 0) AS meals FROM sub_order WHERE org_id = ? AND delivery_date = ? GROUP BY status`, [org_id, open.delivery_date]);
        const by = Object.fromEntries(rows.map((r) => [r.status, { n: Number(r.n), meals: Number(r.meals) }]));
        const live = rows.filter((r) => !['S', 'X'].includes(r.status));
        const [noPick] = await conn.query(
          `SELECT COUNT(*) AS n FROM sub_subscription ss WHERE ss.org_id = ? AND ss.status = 'A'
             AND NOT EXISTS (SELECT 1 FROM sub_order o WHERE o.org_id = ss.org_id AND o.subscription_id = ss.subscription_id AND o.delivery_date = ?)`, [org_id, open.delivery_date]);
        orders = {
          delivery_date: open.delivery_date,
          orders: live.reduce((n, r) => n + Number(r.n), 0), meals: live.reduce((n, r) => n + Number(r.meals), 0),
          paid: (by.C || { n: 0 }).n, unpaid: ((by.O || { n: 0 }).n + (by.P || { n: 0 }).n), skipped: (by.S || { n: 0 }).n,
          not_chosen: Number(noPick.n),
        };
      }
      const cutoffDue = W.filter((w) => w.status === 'P' && w.cutoff_at <= nowStr.slice(0, 16)).map((w) => w.delivery_date);
      const kitchenDue = W.filter((w) => w.status === 'C' && w.delivery_date >= today).map((w) => w.delivery_date);
      const [toDeliver] = await conn.query(`SELECT COUNT(*) AS n, MIN(delivery_date) AS d FROM sub_order WHERE org_id = ? AND status = 'K' AND delivery_date <= ?`, [org_id, today]);
      const [failed] = await conn.query(`SELECT COUNT(*) AS n, MIN(delivery_date) AS d FROM sub_order WHERE org_id = ? AND status = 'F' AND delivery_date >= ?`, [org_id, moment(today).subtract(7, 'days').format('YYYY-MM-DD')]);
      const [subs] = await conn.query(`SELECT SUM(status = 'A') AS active, SUM(status = 'P') AS paused FROM sub_subscription WHERE org_id = ?`, [org_id]);
      const plans = await conn.query(`SELECT plan_name, plan_type, price FROM sub_plan WHERE org_id = ? AND status = 'A'`, [org_id]);
      const [dishGap] = await conn.query(
        `SELECT COUNT(*) AS n FROM (SELECT product_id FROM product_master WHERE org_id = ? GROUP BY product_id
            HAVING MAX(sub_enabled) = 'Y' AND (MAX(sub_price) IS NULL OR MAX(sub_diet) IS NULL)) x`, [org_id]);
      return ok({
        today, menu, orders,
        cutoff_due: cutoffDue, kitchen_due: kitchenDue,
        to_deliver: { count: Number(toDeliver.n), first: ymd(toDeliver.d) },
        failed: { count: Number(failed.n), first: ymd(failed.d) },
        subscribers: { active: Number(subs.active || 0), paused: Number(subs.paused || 0) },
        setup: { plans_without_price: plans.filter((p) => isFixed(p) && !(Number(p.price) > 0)).map((p) => p.plan_name), dishes_missing: Number(dishGap.n) },
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async listWeeks(org_id) {
    const conn = await this.getReadConnection();
    try {
      const s = await this._settings(conn, org_id);
      const weeks = await conn.query(
        `SELECT w.*, (SELECT COUNT(*) FROM sub_menu_item i WHERE i.org_id = w.org_id AND i.delivery_date = w.delivery_date) AS dishes,
                (SELECT COUNT(*) FROM sub_order o WHERE o.org_id = w.org_id AND o.delivery_date = w.delivery_date AND o.status IN ('C','K','D')) AS paid_orders
           FROM sub_menu_week w WHERE w.org_id = ? ORDER BY w.delivery_date DESC LIMIT 30`, [org_id]);
      // the next 6 delivery dates, for creating new weeks
      const next = [];
      const d = nowLocal().startOf('day');
      while (next.length < 6) { d.add(1, 'day'); if (d.day() === Number(s.delivery_weekday)) next.push(d.format('YYYY-MM-DD')); }
      return ok({
        weeks: weeks.map((w) => ({ ...this._weekOut(w), dishes: w.dishes, paid_orders: w.paid_orders, indent_numbers: w.indent_numbers })),
        next_dates: next.map((x) => ({ delivery_date: x, cutoff_at: this._cutoffFor(x, s).format('YYYY-MM-DD HH:mm') })),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async getWeek(org_id, delivery_date) {
    const conn = await this.getReadConnection();
    try {
      const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [org_id, delivery_date]);
      if (!w) return fail(404, 'Week not found');
      return ok({ week: this._weekOut(w), items: await this._menu(conn, org_id, delivery_date) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /** Create or update a week's menu. body: { delivery_date, cutoff_at?, note, status:'D'|'P', items:[{product_id, chef_pick, max_qty}] } */
  async saveWeek(user, b) {
    if (!moment(b.delivery_date, 'YYYY-MM-DD', true).isValid()) return fail(400, 'Choose a delivery date');
    const items = (b.items || []).filter((i) => i.product_id);
    if (b.status === 'P' && items.length < 1) return fail(400, 'Add at least one dish before publishing');
    const conn = await this.getWriteConnection();
    try {
      await conn.begintransaction();
      const s = await this._settings(conn, user.org_id);
      const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [user.org_id, b.delivery_date]);
      if (w && ['C', 'K'].includes(w.status)) { await conn.rollback(); return fail(400, 'This week is already cut off; the menu cannot change'); }
      const cutoff = b.cutoff_at && moment(b.cutoff_at, 'YYYY-MM-DD HH:mm', true).isValid() ? b.cutoff_at : this._cutoffFor(b.delivery_date, s).format('YYYY-MM-DD HH:mm');
      if (moment(cutoff, 'YYYY-MM-DD HH:mm').isAfter(moment(b.delivery_date, 'YYYY-MM-DD').endOf('day'))) { await conn.rollback(); return fail(400, 'The cutoff must be before the delivery date'); }
      const now = new Date();
      const v = { status: b.status === 'P' ? 'P' : 'D', cutoff_at: `${cutoff}:00`, note: b.note ? String(b.note).slice(0, 500) : null, updated_by: user.user_id, updated_date: now };
      await conn.query(`INSERT INTO sub_menu_week SET ? ON DUPLICATE KEY UPDATE ?`,
        [{ org_id: user.org_id, delivery_date: b.delivery_date, ...v, created_by: user.user_id, created_date: now }, v]);
      // dishes newly added to the week must be marked "Available on the online weekly menu" in Product Master
      const before = new Set((await conn.query(`SELECT product_id FROM sub_menu_item WHERE org_id = ? AND delivery_date = ?`, [user.org_id, b.delivery_date])).map((r) => r.product_id));
      const added = items.map((i) => i.product_id).filter((id) => !before.has(id));
      if (added.length) {
        const off = await conn.query(
          `SELECT product_id, MAX(product_name) AS name FROM product_master WHERE org_id = ? AND product_id IN (?) GROUP BY product_id HAVING MAX(sub_enabled) <> 'Y'`,
          [user.org_id, added]);
        if (off.length) { await conn.rollback(); return fail(400, `Not available for the online menu: ${off.map((o) => o.name).join(', ')}. Tick "Available on the online weekly menu" in Product Master first.`); }
      }
      // a published menu needs a price and a kind for every dish (prices make the plan totals)
      if (v.status === 'P' && items.length) {
        const unpriced = await conn.query(
          `SELECT MAX(product_name) AS name FROM product_master WHERE org_id = ? AND product_id IN (?) GROUP BY product_id HAVING MAX(sub_price) IS NULL`,
          [user.org_id, items.map((i) => i.product_id)]);
        if (unpriced.length) { await conn.rollback(); return fail(400, `Set a price before publishing: ${unpriced.map((x) => x.name).join(', ')} (Shop setup → Dish prices)`); }
      }
      // dishes already in customers' baskets cannot be removed once the week is published
      if (w && w.status === 'P') {
        const used = await conn.query(
          `SELECT DISTINCT oi.product_id FROM sub_order_item oi JOIN sub_order o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
            WHERE o.org_id = ? AND o.delivery_date = ? AND o.status NOT IN ('S','X')`, [user.org_id, b.delivery_date]);
        const keep = new Set(items.map((i) => i.product_id));
        const missing = used.filter((u) => !keep.has(u.product_id));
        if (missing.length) { await conn.rollback(); return fail(400, `Customers have already chosen ${missing.length} of the removed dish(es); keep them on the menu`); }
      }
      await conn.query(`DELETE FROM sub_menu_item WHERE org_id = ? AND delivery_date = ?`, [user.org_id, b.delivery_date]);
      let n = 0;
      for (const it of items) {
        await conn.query(`INSERT INTO sub_menu_item (org_id, delivery_date, product_id, sort_order, chef_pick, max_qty) VALUES (?, ?, ?, ?, ?, ?)`,
          [user.org_id, b.delivery_date, it.product_id, n++, it.chef_pick === 'Y' ? 'Y' : 'N', parseInt(it.max_qty, 10) > 0 ? parseInt(it.max_qty, 10) : null]);
      }
      await conn.commit();
      return ok({ message: v.status === 'P' ? 'Menu published – customers can order now' : 'Menu saved as draft' });
    } catch (e) {
      try { await conn.rollback(); } catch (x) {}
      throw e;
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Orders for a delivery date + kitchen totals per dish + counts per zone. */
  /**
   * Kitchen list: paid orders of a delivery with order number, customer name and dishes / quantities only -
   * no prices, totals, addresses, phone numbers or e-mails.
   */
  async kitchenList(org_id, delivery_date) {
    const r = await this.weekOrders(org_id, delivery_date);
    if (r.status !== 200) return r;
    const paid = r.orders.filter((o) => ['C', 'K', 'D'].includes(o.status));
    return ok({
      kitchen_view: true,
      week: r.week, shop_name: r.shop_name, indent_numbers: r.indent_numbers,
      summary: { orders: paid.length, meals: r.summary.meals, delivered: r.summary.delivered },
      totals: r.totals.map(({ topup_revenue, ...t }) => t), // units only - no money for the kitchen
      orders: paid.map((o) => ({
        order_id: o.order_id, delivery_date: o.delivery_date, customer_name: o.ship_name, meals: o.meals, status: o.status,
        status_label: o.status_label, picked_by: o.picked_by, items: o.items.map(({ product_id, name, qty, topup }) => ({ product_id, name, qty, topup })),
      })),
    });
  }

  async weekOrders(org_id, delivery_date) {
    const conn = await this.getReadConnection();
    try {
      const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [org_id, delivery_date]);
      const orders = await conn.query(
        `SELECT o.*, c.email FROM sub_order o JOIN sub_customer c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          WHERE o.org_id = ? AND o.delivery_date = ? ORDER BY o.zone_id, o.ship_postal, o.customer_id, o.order_id`, [org_id, delivery_date]);
      if (!w) return fail(404, 'Week not found');
      const items = await this._orderItems(conn, org_id, orders.map((o) => o.order_id));
      const zones = Object.fromEntries((await conn.query(`SELECT zone_id, zone_name FROM sub_zone WHERE org_id = ?`, [org_id])).map((z) => [z.zone_id, z.zone_name]));
      // per dish (paid orders): all units, the units added from the top-up strip and their revenue (before tax)
      const totals = {};
      orders.filter((o) => ['C', 'K', 'D'].includes(o.status)).forEach((o) => (items[o.order_id] || []).forEach((it) => {
        const t = totals[it.product_id] = totals[it.product_id] || { product_id: it.product_id, name: it.name, qty: 0, topup_qty: 0, topup_revenue: 0 };
        t.qty += it.qty;
        if (it.topup) { t.topup_qty += it.qty; t.topup_revenue = money(t.topup_revenue + it.qty * Number(it.unit_price || 0)); }
      }));
      const tl = Object.values(totals);
      const sum = (st) => orders.filter((o) => st.includes(o.status));
      const st = await this._settings(conn, org_id);
      return ok({
        week: this._weekOut(w),
        shop_name: st.shop_name,
        indent_numbers: w && w.indent_numbers,
        summary: {
          orders: orders.length, paid: sum(['C', 'K', 'D']).length, open: sum(['O', 'P']).length, failed: sum(['F']).length,
          skipped: sum(['S']).length, delivered: sum(['D']).length,
          meals: sum(['C', 'K', 'D']).reduce((s, o) => s + o.meals, 0),
          revenue: money(sum(['C', 'K', 'D']).reduce((s, o) => s + Number(o.total), 0)),
          discounts: money(sum(['C', 'K', 'D']).reduce((s, o) => s + Number(o.promo_discount || 0), 0)),
          topup_units: tl.reduce((n, t) => n + t.topup_qty, 0),
          topup_revenue: money(tl.reduce((n, t) => n + t.topup_revenue, 0)),
        },
        totals: tl.sort((a, b) => b.qty - a.qty),
        orders: orders.map((o) => ({ ...this._orderOut(o, items[o.order_id]), email: o.email, zone_name: zones[o.zone_id] || o.zone_id })),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /**
   * Cutoff run for a delivery date (admin button, or automatic when SUB_AUTO_CUTOFF=Y):
   *  1. active subscriptions without an order get chef's choice
   *  2. unpaid orders (open / awaiting payment / failed) are charged to the saved card
   *  3. the week locks (status C)
   */
  async runCutoff(user, delivery_date) {
    const conn = await this.getWriteConnection();
    const org_id = user.org_id;
    const result = { created: 0, charged: 0, failed: [], skipped_unpaid: 0 };
    try {
      const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [org_id, delivery_date]);
      if (!w) return fail(404, 'Week not found');
      if (w.status === 'D') return fail(400, 'Publish the menu first');
      if (w.status === 'K') return fail(400, 'This week has already been sent to the kitchen');
      const menu = await this._menu(conn, org_id, delivery_date);
      if (!menu.length) return fail(400, 'The menu has no dishes');
      const s = await this._settings(conn, org_id);
      const overrides = await this._overrides(conn, org_id);
      const menuById = Object.fromEntries(menu.map((m) => [m.product_id, m]));
      const now = new Date();
      result.no_dishes = [];

      // 1. chef's choice for subscribers who did nothing
      const subs = await conn.query(
        `SELECT ss.*, c.diet_pref FROM sub_subscription ss JOIN sub_customer c ON c.org_id = ss.org_id AND c.customer_id = ss.customer_id
          WHERE ss.org_id = ? AND c.status = 'A' AND ss.start_date <= ?
            AND (ss.status = 'A' OR (ss.status = 'P' AND ss.paused_until IS NOT NULL AND ss.paused_until <= ?))
            AND NOT EXISTS (SELECT 1 FROM sub_order o WHERE o.org_id = ss.org_id AND o.subscription_id = ss.subscription_id AND o.delivery_date = ?)
          ORDER BY ss.customer_id, ss.created_date`,
        [org_id, delivery_date, delivery_date, delivery_date]);
      for (const sub of subs) {
        const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [org_id, sub.customer_id]);
        const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ?`, [org_id, sub.plan_id]);
        const zone = await this._feeZone(conn, org_id, c.customer_id, delivery_date, '', (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [org_id, c.zone_id]))[0]);
        const picks = this._chefChoice(menu, plan, plan.meals_per_week, sub.diet_pref, overrides[plan.plan_id]);
        if (!picks.length) { result.no_dishes.push({ customer: c.full_name, plan: plan.plan_name }); continue; }
        const order_id = await this._seq(conn, org_id, 'SUBO', 'SO');
        const sub0 = isFixed(plan) ? weeklyPrice(plan) : picks.reduce((n, x) => n + x.qty * x.unit_price, 0);
        await conn.query(`INSERT INTO sub_order SET ?`, [{
          org_id, order_id, customer_id: c.customer_id, subscription_id: sub.subscription_id, delivery_date, plan_id: plan.plan_id,
          meals: plan.meals_per_week, status: 'O', picked_by: 'A', ...this._price(sub0, zone, s, { regular: regularOf(picks, menuById, sub0) }),
          ...this._shipFrom(c), created_date: now, updated_date: now,
        }]);
        await this._writeItems(conn, org_id, order_id, picks);
        if (sub.status === 'P') await conn.query(`UPDATE sub_subscription SET status = 'A', paused_until = NULL WHERE org_id = ? AND subscription_id = ?`, [org_id, sub.subscription_id]);
        result.created++;
      }

      // 2. charge unpaid orders
      const unpaid = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND delivery_date = ? AND status IN ('O','P','F') ORDER BY customer_id, order_id`, [org_id, delivery_date]);
      for (const o0 of unpaid) {
        let o = o0;
        const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [org_id, o.customer_id]);
        const [plan] = await conn.query(`SELECT * FROM sub_plan WHERE org_id = ? AND plan_id = ?`, [org_id, o.plan_id]);
        // one delivery fee a week per customer (re-checked here, in case a plan's week was skipped or cancelled)
        const zone = await this._feeZone(conn, org_id, o.customer_id, delivery_date, o.order_id, (await conn.query(`SELECT * FROM sub_zone WHERE org_id = ? AND zone_id = ?`, [org_id, o.zone_id || c.zone_id]))[0]);
        // an order with no meals (should not happen) gets chef's choice; then meals are priced with today's dish prices.
        // Top-ups keep the price they were added at.
        const tp = await this._topupReady(conn);
        const lines = await conn.query(`SELECT product_id, qty${tp ? ', unit_price, added_via' : ''} FROM sub_order_item WHERE org_id = ? AND order_id = ?`, [org_id, o.order_id]);
        const tops = lines.filter((it) => it.added_via === 'TOPUP').map((it) => ({ product_id: it.product_id, qty: Number(it.qty), unit_price: Number(it.unit_price || 0), added_via: 'TOPUP' }));
        let items = lines.filter((it) => it.added_via !== 'TOPUP').map((it) => ({ product_id: it.product_id, qty: it.qty }));
        if (!items.length && plan) { items = this._chefChoice(menu, plan, o.meals, c.diet_pref, overrides[plan.plan_id]); await this._writeItems(conn, org_id, o.order_id, [...items, ...tops]); }
        if (plan) {
          const byId = Object.fromEntries(menu.map((m) => [m.product_id, m]));
          const priced = items.map((it) => ({ ...it, unit_price: byId[it.product_id] ? unitPrice(plan, byId[it.product_id], overrides[plan.plan_id]) : null }));
          if (priced.length && priced.every((it) => it.unit_price !== null)) {
            const sub0 = isFixed(plan) ? weeklyPrice(plan) : priced.reduce((n, x) => n + x.qty * x.unit_price, 0);
            // a discount code the customer applied stays on the week (it was checked when applied)
            const price = this._price(sub0, zone, s, { regular: regularOf(priced, byId, sub0), promo: await this._promoRow(conn, org_id, o.promo_code), topups: tp ? topupSum(tops) : undefined });
            await conn.query(`UPDATE sub_order SET ? WHERE org_id = ? AND order_id = ?`, [price, org_id, o.order_id]);
            await this._writeItems(conn, org_id, o.order_id, [...priced, ...tops]);
            o = { ...o, ...price };
          }
        }
        const r = await pay.chargeSaved({ order: { ...o, delivery_date: ymd(o.delivery_date) }, customer: c });
        await conn.query(
          `INSERT INTO sub_payment (org_id, order_id, customer_id, amount, provider, provider_ref, status, card_brand, card_last4, receipt_url, failure_message, created_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [org_id, o.order_id, o.customer_id, o.total, pay.MODE, r.ref || null, r.ok ? 'S' : 'F', c.card_brand, c.card_last4, r.receipt_url || null, r.ok ? null : r.message, now]);
        await conn.query(`UPDATE sub_order SET status = ?, updated_date = ? WHERE org_id = ? AND order_id = ?`, [r.ok ? 'C' : 'F', now, org_id, o.order_id]);
        if (r.ok) { result.charged++; later(() => subMail.orderConfirmed(org_id, o.order_id)); }
        else { result.failed.push({ order_id: o.order_id, customer: c.full_name, message: r.message }); later(() => subMail.paymentFailed(org_id, o.order_id, r.message)); }
      }

      // 3. lock the week
      await conn.query(`UPDATE sub_menu_week SET status = 'C', updated_by = ?, updated_date = ? WHERE org_id = ? AND delivery_date = ?`, [user.user_id, now, org_id, delivery_date]);
      return ok({
        message: `Cutoff done: ${result.created} chef's-choice order(s) created, ${result.charged} charged, ${result.failed.length} payment(s) failed${result.no_dishes.length ? `, ${result.no_dishes.length} subscriber(s) skipped - no priced dish for their plan on this menu` : ''}`,
        ...result,
      });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Retry a failed payment (or mark it paid manually, e.g. e-Transfer received). */
  async chargeOrder(user, b) {
    const conn = await this.getWriteConnection();
    try {
      const [o] = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND order_id = ?`, [user.org_id, b.order_id]);
      if (!o) return fail(404, 'Order not found');
      if (!['O', 'P', 'F'].includes(o.status)) return fail(400, 'This order is not waiting for payment');
      const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [user.org_id, o.customer_id]);
      const now = new Date();
      let r;
      if (b.manual) r = { ok: true, ref: `manual_${user.user_id}_${Date.now()}`, provider: 'manual' };
      else r = await pay.chargeSaved({ order: { ...o, delivery_date: ymd(o.delivery_date) }, customer: c });
      await conn.query(
        `INSERT INTO sub_payment (org_id, order_id, customer_id, amount, provider, provider_ref, status, card_brand, card_last4, receipt_url, failure_message, created_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.org_id, o.order_id, o.customer_id, o.total, r.provider || pay.MODE, r.ref || null, r.ok ? 'S' : 'F',
          b.manual ? null : c.card_brand, b.manual ? null : c.card_last4, r.receipt_url || null, r.ok ? (b.manual ? String(b.note || 'Marked paid').slice(0, 500) : null) : r.message, now]);
      await conn.query(`UPDATE sub_order SET status = ?, updated_date = ? WHERE org_id = ? AND order_id = ?`, [r.ok ? 'C' : 'F', now, user.org_id, o.order_id]);
      if (r.ok) { await this._activate(conn, user.org_id, o.order_id); later(() => subMail.orderConfirmed(user.org_id, o.order_id)); }
      return r.ok ? ok({ message: 'Payment recorded' }) : fail(402, `Payment failed: ${r.message}`);
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Mark delivered / cancel / not delivered. body: { order_ids:[...], status:'D'|'X'|'K', note } */
  async setOrderStatus(user, b) {
    const ids = (b.order_ids || []).filter(Boolean);
    if (!ids.length) return fail(400, 'Choose at least one order');
    if (!['D', 'X', 'K'].includes(b.status)) return fail(400, 'Unknown status');
    const conn = await this.getWriteConnection();
    try {
      const now = new Date();
      const allowed = b.status === 'D' ? ['C', 'K'] : b.status === 'K' ? ['D'] : ['O', 'P', 'F', 'C', 'K'];
      const r = await conn.query(
        `UPDATE sub_order SET status = ?, delivered_date = ?, delivered_by = ?, updated_date = ? WHERE org_id = ? AND order_id IN (?) AND status IN (?)`,
        [b.status, b.status === 'D' ? now : null, b.status === 'D' ? user.user_id : null, now, user.org_id, ids, allowed]);
      const msg = { D: 'marked delivered', X: 'cancelled', K: 'moved back to not delivered' }[b.status];
      return ok({ message: `${r.affectedRows} order(s) ${msg}${b.status === 'X' ? '. Refund any payment from the Stripe dashboard.' : ''}` });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /**
   * Kitchen run: totals confirmed meals per dish and raises one indent per producing kitchen from the hub branch,
   * using the normal indent flow (kitchen accepts, finalize, dispatch with batches, receipt).
   */
  async sendToKitchen(user, delivery_date) {
    const { IndentModule } = require('./indent_module');
    const conn = await this.getWriteConnection();
    try {
      const [w] = await conn.query(`SELECT * FROM sub_menu_week WHERE org_id = ? AND delivery_date = ?`, [user.org_id, delivery_date]);
      if (!w) return fail(404, 'Week not found');
      if (w.status !== 'C') return fail(400, w.status === 'K' ? `Already sent to the kitchen (${w.indent_numbers})` : 'Run the cutoff first');
      const s = await this._settings(conn, user.org_id);
      if (!s.hub_branch_id) return fail(400, 'Choose the hub branch in Shop settings first');
      const rows = await conn.query(
        `SELECT oi.product_id, SUM(oi.qty) AS qty, MAX(p.product_name) AS name, MAX(p.product_price) AS price,
                MAX(COALESCE(p.producing_branch_id, p.branch_id)) AS kitchen_id
           FROM sub_order o JOIN sub_order_item oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN product_master p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE o.org_id = ? AND o.delivery_date = ? AND o.status = 'C'
          GROUP BY oi.product_id`, [user.org_id, delivery_date]);
      if (!rows.length) return fail(400, 'No confirmed (paid) orders to send');
      const byKitchen = {};
      rows.forEach((r) => (byKitchen[r.kitchen_id] = byKitchen[r.kitchen_id] || []).push(r));
      const numbers = [];
      // the kitchen should have everything ready the evening before delivery
      const readyBy = moment.tz(delivery_date, 'YYYY-MM-DD', TZ).subtract(1, 'day').hour(18).minute(0).toISOString();
      for (const [kitchen_id, list] of Object.entries(byKitchen)) {
        const res = await new IndentModule().createIndentData({
          org_id: user.org_id, branch_id: s.hub_branch_id, user_id: user.user_id, status: 'C', kitchen_id,
          self_customer: 'S', priority_flag: 'N', delivery_by_datetime: readyBy,
          indent_details: list.map((r) => ({ item_code: r.product_id, item_name: r.name, item_cost: r.price, qty_ordered: Number(r.qty), mandatory_status: 'N' })),
        });
        const no = res && res.indent && res.indent.indent_number;
        if (no) numbers.push(no);
      }
      const now = new Date();
      await conn.query(`UPDATE sub_order SET status = 'K', updated_date = ? WHERE org_id = ? AND delivery_date = ? AND status = 'C'`, [now, user.org_id, delivery_date]);
      await conn.query(`UPDATE sub_menu_week SET status = 'K', indent_numbers = ?, updated_by = ?, updated_date = ? WHERE org_id = ? AND delivery_date = ?`,
        [numbers.join(', ').slice(0, 200), user.user_id, now, user.org_id, delivery_date]);
      return ok({ message: `Sent to the kitchen: ${numbers.join(', ') || 'indent created'}`, indent_numbers: numbers });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Discount codes with how often each has been used (orders not skipped or cancelled; paid ones separately). */
  async listPromos(org_id) {
    const conn = await this.getReadConnection();
    try {
      const rows = await conn.query(
        `SELECT p.*,
                (SELECT COUNT(*) FROM sub_order o WHERE o.org_id = p.org_id AND o.promo_code = p.promo_code AND o.status NOT IN ('S','X')) AS used,
                (SELECT COUNT(*) FROM sub_order o WHERE o.org_id = p.org_id AND o.promo_code = p.promo_code AND o.status IN ('C','K','D')) AS paid,
                (SELECT COALESCE(SUM(o.promo_discount),0) FROM sub_order o WHERE o.org_id = p.org_id AND o.promo_code = p.promo_code AND o.status IN ('C','K','D')) AS given
           FROM sub_promo p WHERE p.org_id = ? ORDER BY p.status, p.created_date DESC`, [org_id]);
      return ok({
        promos: rows.map((r) => ({
          ...r, discount_value: Number(r.discount_value), min_subtotal: r.min_subtotal === null ? null : Number(r.min_subtotal),
          valid_from: ymd(r.valid_from), valid_to: ymd(r.valid_to), used: Number(r.used), paid: Number(r.paid), given: Number(r.given),
        })),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async savePromo(user, b) {
    const code = cleanCode(b.promo_code);
    if (!PROMO_RE.test(code)) return fail(400, 'Code: 3-30 letters or digits (no spaces), e.g. WELCOME10');
    const type = b.discount_type === 'A' ? 'A' : 'P';
    const value = Number(b.discount_value);
    if (type === 'P' && !(value > 0 && value <= 100)) return fail(400, 'Percent off must be between 1 and 100');
    if (type === 'A' && !(value > 0 && value < 1000)) return fail(400, 'Amount off must be more than 0, e.g. 10.00');
    const num = (v, int) => (v === '' || v === null || v === undefined ? null : int ? parseInt(v, 10) : Number(v));
    const min = num(b.min_subtotal);
    if (min !== null && !(min >= 0)) return fail(400, 'Minimum meals amount must be 0 or more');
    const maxUses = num(b.max_uses, true);
    const perCust = num(b.max_per_customer, true);
    if ((maxUses !== null && !(maxUses >= 1)) || (perCust !== null && !(perCust >= 1))) return fail(400, 'Use limits must be 1 or more (leave empty for no limit)');
    const date = (d) => (d ? (moment(d, 'YYYY-MM-DD', true).isValid() ? d : 'bad') : null);
    const from = date(b.valid_from);
    const to = date(b.valid_to);
    if (from === 'bad' || to === 'bad') return fail(400, 'Dates must be YYYY-MM-DD');
    if (from && to && to < from) return fail(400, 'Valid to must be on or after Valid from');
    const v = {
      description: b.description ? String(b.description).slice(0, 200) : null, discount_type: type, discount_value: money(value),
      min_subtotal: min === null ? null : money(min), valid_from: from, valid_to: to, max_uses: maxUses, max_per_customer: perCust,
      new_customers_only: b.new_customers_only === 'Y' ? 'Y' : 'N', status: b.status === 'I' ? 'I' : 'A',
      updated_by: user.user_id, updated_date: new Date(),
    };
    const conn = await this.getWriteConnection();
    try {
      if (b.isNew) {
        const [x] = await conn.query(`SELECT 1 FROM sub_promo WHERE org_id = ? AND promo_code = ?`, [user.org_id, code]);
        if (x) return fail(409, `${code} already exists - edit it instead`);
      }
      await conn.query(`INSERT INTO sub_promo SET ? ON DUPLICATE KEY UPDATE ?`,
        [{ org_id: user.org_id, promo_code: code, ...v, created_by: user.user_id, created_date: new Date() }, v]);
      return ok({ message: `Discount code ${code} saved` });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  async listCustomers(org_id, q) {
    const conn = await this.getReadConnection();
    try {
      const rows = await conn.query(
        `SELECT c.customer_id, c.email, c.full_name, c.phone, c.city, c.postal_code, c.zone_id, c.status, c.created_date,
                c.card_brand, c.card_last4,
                (SELECT ss.status FROM sub_subscription ss WHERE ss.org_id = c.org_id AND ss.customer_id = c.customer_id ORDER BY ss.created_date DESC LIMIT 1) AS sub_status,
                (SELECT ss.plan_id FROM sub_subscription ss WHERE ss.org_id = c.org_id AND ss.customer_id = c.customer_id ORDER BY ss.created_date DESC LIMIT 1) AS plan_id,
                (SELECT GROUP_CONCAT(pl.plan_name ORDER BY ss.created_date SEPARATOR ', ') FROM sub_subscription ss JOIN sub_plan pl ON pl.org_id = ss.org_id AND pl.plan_id = ss.plan_id
                  WHERE ss.org_id = c.org_id AND ss.customer_id = c.customer_id AND ss.status IN ('A','P','N')) AS plan_names,
                (SELECT COUNT(*) FROM sub_order o WHERE o.org_id = c.org_id AND o.customer_id = c.customer_id AND o.status IN ('C','K','D')) AS paid_orders,
                (SELECT COALESCE(SUM(p.amount),0) FROM sub_payment p WHERE p.org_id = c.org_id AND p.customer_id = c.customer_id AND p.status = 'S') AS total_paid,
                (SELECT MAX(o.delivery_date) FROM sub_order o WHERE o.org_id = c.org_id AND o.customer_id = c.customer_id AND o.status IN ('C','K','D')) AS last_delivery
           FROM sub_customer c WHERE c.org_id = ? ${q ? 'AND (c.full_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)' : ''}
          ORDER BY c.created_date DESC LIMIT 500`, q ? [org_id, `%${q}%`, `%${q}%`, `%${q}%`] : [org_id]);
      return ok({ customers: rows.map((r) => ({ ...r, total_paid: Number(r.total_paid), last_delivery: ymd(r.last_delivery) })) });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  async customerDetail(org_id, customer_id) {
    const conn = await this.getReadConnection();
    try {
      const [c] = await conn.query(`SELECT * FROM sub_customer WHERE org_id = ? AND customer_id = ?`, [org_id, customer_id]);
      if (!c) return fail(404, 'Subscriber not found');
      const subs = await conn.query(`SELECT * FROM sub_subscription WHERE org_id = ? AND customer_id = ? ORDER BY created_date DESC`, [org_id, customer_id]);
      const orders = await conn.query(`SELECT * FROM sub_order WHERE org_id = ? AND customer_id = ? ORDER BY delivery_date DESC LIMIT 52`, [org_id, customer_id]);
      const items = await this._orderItems(conn, org_id, orders.map((o) => o.order_id));
      const payments = await conn.query(`SELECT * FROM sub_payment WHERE org_id = ? AND customer_id = ? ORDER BY created_date DESC LIMIT 100`, [org_id, customer_id]);
      return ok({
        customer: this._customerOut(c),
        subscriptions: subs.map((x) => ({ ...x, start_date: ymd(x.start_date), paused_until: ymd(x.paused_until) })),
        orders: orders.map((o) => this._orderOut(o, items[o.order_id])),
        payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
      });
    } finally {
      await this.releaseReadConnection(conn);
    }
  }

  /** Staff sets a temporary password for a subscriber who forgot theirs (until self-service reset exists). */
  async resetCustomerPassword(user, customer_id, b) {
    const pwd = b && String(b.new_password || '');
    if (pwd.length < 8) return fail(400, 'The temporary password must be at least 8 characters');
    const conn = await this.getWriteConnection();
    try {
      const r = await conn.query(`UPDATE sub_customer SET pwd = ?, updated_date = ? WHERE org_id = ? AND customer_id = ?`,
        [await hashPassword(pwd), new Date(), user.org_id, customer_id]);
      if (!r.affectedRows) return fail(404, 'Subscriber not found');
      return ok({ message: 'Password reset. Share it with the customer and ask them to change it under My details.' });
    } finally {
      await this.releaseWriteConnection(conn);
    }
  }

  /** Automatic cutoff (SUB_AUTO_CUTOFF=Y): weeks whose cutoff passed are cut off by the system user. */
  async autoCutoff() {
    const conn = await this.getReadConnection();
    let due = [];
    try {
      due = await conn.query(`SELECT org_id, delivery_date FROM sub_menu_week WHERE status = 'P' AND cutoff_at <= ?`, [nowLocal().format('YYYY-MM-DD HH:mm:ss')]);
    } finally {
      await this.releaseReadConnection(conn);
    }
    for (const w of due) {
      const r = await this.runCutoff({ org_id: w.org_id, user_id: 'system' }, ymd(w.delivery_date));
      console.info(`[shop] auto cutoff ${w.org_id} ${ymd(w.delivery_date)}: ${r.message}`);
    }
  }
}

const subscriptionModule = new SubscriptionModule();
if (process.env.SUB_AUTO_CUTOFF === 'Y') {
  setInterval(() => subscriptionModule.autoCutoff().catch((e) => console.error('[shop] auto cutoff failed:', e.message)), 15 * 60 * 1000);
}

module.exports = { subscriptionModule, STATUS_LABEL };
