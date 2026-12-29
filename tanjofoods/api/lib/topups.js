// Top-up items – products staff switch on (optionally for a date window) to be offered
// in the "Top up your order" strip in the cart and at checkout.
// Needs database/migrations/2026-12-29_topups.sql. Until that has run, everything here
// quietly reports "no top-ups" so the shop keeps working.
const { pool } = require("../db");

let known = null, checkedAt = 0;
/** true once products.is_topup and order_items.added_via exist */
async function ready() {
  if (known === true || Date.now() - checkedAt < 60000) return !!known;
  checkedAt = Date.now();
  try {
    const [rows] = await pool.query(
      `SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
          AND ((TABLE_NAME = 'products' AND COLUMN_NAME IN ('is_topup','topup_from','topup_to')) OR (TABLE_NAME = 'order_items' AND COLUMN_NAME = 'added_via'))`);
    known = rows[0].n === 4;
  } catch (e) { known = false; }
  if (!known) console.warn("[topups] database update 2026-12-29_topups.sql not applied yet – top-ups switched off");
  return known;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Why a product is / is not shown as a top-up today (admin list). */
function reason(p, day = today()) {
  if (!p.is_topup) return { live: false, why: "Switched off" };
  if (p.status !== "ACTIVE") return { live: false, why: `Product is ${String(p.status).replace(/_/g, " ").toLowerCase()}` };
  if (!(Number(p.price) > 0)) return { live: false, why: "No price" };
  if (p.category_active === 0) return { live: false, why: "Category is hidden on the shop" };
  if (p.sold_out) return { live: false, why: "Out of stock" };
  if (p.topup_from && p.topup_from > day) return { live: false, why: `Starts ${p.topup_from}` };
  if (p.topup_to && p.topup_to < day) return { live: false, why: `Ended ${p.topup_to}` };
  return { live: true, why: p.topup_to ? `Showing until ${p.topup_to}` : "Showing" };
}

/** SKUs switched on for today's date (stock / status are checked by the caller). */
async function skusForToday() {
  if (!(await ready())) return new Set();
  const d = today();
  const [rows] = await pool.query(
    `SELECT sku FROM products WHERE is_topup = 1 AND (topup_from IS NULL OR topup_from <= ?) AND (topup_to IS NULL OR topup_to >= ?)`, [d, d]);
  return new Set(rows.map(r => r.sku));
}

module.exports = { ready, today, reason, skusForToday };
