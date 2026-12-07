-- Product information pages (QR code on the packet -> /p/<SKU>)
-- New fields: French heating instructions, storage instructions EN/FR, label claims, page-view counter.
-- Data: from the packet labels (B2C cooking-instruction PDF): French heating text, claims, UPC barcodes.
-- Applied once by setup-db (schema_migrations). On an existing database run it once with:
--   sudo mysql <DB> < tanjofoods/database/migrations/2026-12-07_product_info_pages.sql

ALTER TABLE products
  ADD COLUMN heating_instructions_fr TEXT         NULL AFTER heating_instructions,
  ADD COLUMN storage_instructions_en VARCHAR(300) NULL AFTER heating_instructions_fr,
  ADD COLUMN storage_instructions_fr VARCHAR(300) NULL AFTER storage_instructions_en,
  ADD COLUMN label_claims            VARCHAR(255) NULL AFTER dietary_tags,      -- NO_PRESERVATIVES,NO_ARTIFICIAL
  ADD COLUMN info_views              INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN info_last_view          DATETIME     NULL;

INSERT IGNORE INTO settings (setting_key, setting_value, description) VALUES
 ('info_manufacturer', 'Thanjai Food Factory · 8451 Chemin Dalton, Mont-Royal (QC) H4T 1V5, Canada', 'Manufacturer line on product information (QR) pages'),
 ('info_contact',      '514-833-8332 (WhatsApp) · info@thanjaisnacks.com',                          'Contact line on product information (QR) pages');

-- French heating text (same steps as the English one on the labels), only where still empty
UPDATE products
   SET heating_instructions_fr = 'Micro-ondes 1,5 à 2 minutes (chauffer jusqu''à une température interne de 60 °C / 140 °F ; le temps varie selon le micro-ondes). Laisser reposer 1 à 2 minutes avant de servir.'
 WHERE sku LIKE 'TF-FZ-%' AND heating_instructions_fr IS NULL AND heating_instructions LIKE 'Microwave 1.5–2 minutes%';

-- Claims printed on every frozen label
UPDATE products SET label_claims = 'NO_PRESERVATIVES,NO_ARTIFICIAL'
 WHERE sku IN ('TF-FZ-001','TF-FZ-002','TF-FZ-003','TF-FZ-004','TF-FZ-005','TF-FZ-006','TF-FZ-007','TF-FZ-008','TF-FZ-009','TF-FZ-010','TF-FZ-011')
   AND label_claims IS NULL;

-- UPC barcodes from the labels (check digits verified), only where still empty
UPDATE products SET upc_barcode = CASE sku
    WHEN 'TF-FZ-001' THEN '628693224093' WHEN 'TF-FZ-002' THEN '628693224321' WHEN 'TF-FZ-003' THEN '628693224338'
    WHEN 'TF-FZ-004' THEN '628693224345' WHEN 'TF-FZ-005' THEN '628693224352' WHEN 'TF-FZ-006' THEN '628693224314'
    WHEN 'TF-FZ-007' THEN '628693224130' WHEN 'TF-FZ-008' THEN '628693224116' WHEN 'TF-FZ-009' THEN '628693224123'
    WHEN 'TF-FZ-010' THEN '628693224390' WHEN 'TF-FZ-011' THEN '628693224154' END
 WHERE sku IN ('TF-FZ-001','TF-FZ-002','TF-FZ-003','TF-FZ-004','TF-FZ-005','TF-FZ-006','TF-FZ-007','TF-FZ-008','TF-FZ-009','TF-FZ-010','TF-FZ-011')
   AND (upc_barcode IS NULL OR upc_barcode = '');
