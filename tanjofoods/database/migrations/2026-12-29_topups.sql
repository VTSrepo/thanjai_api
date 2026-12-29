-- Top-up items ("Top up your order" strip in the cart and at checkout)
-- products.is_topup + optional date window: staff rotate which items are offered as top-ups.
-- order_items.added_via: 'TOPUP' when the customer added the item from the top-up strip (for the Product sales report).
-- Applied once by setup-db (schema_migrations). On an existing database run it once with:
--   sudo mysql <DB> < tanjofoods/database/migrations/2026-12-29_topups.sql

ALTER TABLE products
  ADD COLUMN is_topup   TINYINT(1) NOT NULL DEFAULT 0 AFTER is_featured,
  ADD COLUMN topup_from DATE       NULL AFTER is_topup,
  ADD COLUMN topup_to   DATE       NULL AFTER topup_from,
  ADD INDEX ix_products_topup (is_topup);

ALTER TABLE order_items
  ADD COLUMN added_via VARCHAR(20) NULL AFTER line_total;   -- NULL = normal, 'TOPUP' = from the top-up strip
