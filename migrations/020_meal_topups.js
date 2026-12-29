/**
 * 020: Weekly Meals top-ups - extra dishes customers add to their week at the dish's normal online price.
 *  - product_master: "Eligible for Top-up" switch, optional Show from / Show until dates, optional size and French name / size
 *  - sub_order: topup_amount (top-ups on the bill, before tax)
 *  - sub_order_item: added_via ('PLAN' = one of the plan's meals, 'TOPUP' = added from the "Top up your order" strip);
 *    it joins the primary key, so a dish can be both a meal and a top-up line of the same order
 *  - sub_topup_log: who switched what, when
 * Safe to run again. Until it has run, the app works as before with top-ups switched off.
 */
const addColumns = async (conn, table, cols) => {
  const [rows] = await conn.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]);
  const have = new Set(rows.map((r) => r.COLUMN_NAME.toLowerCase()));
  const added = [];
  for (const [col, def] of cols) {
    if (have.has(col)) continue;
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`);
    added.push(col);
  }
  return added;
};

module.exports = async function mealTopups(conn) {
  const added = [
    ...(await addColumns(conn, "product_master", [
      ["sub_topup", "VARCHAR(1) NOT NULL DEFAULT 'N' AFTER sub_discount_pct"], // Y = Eligible for Top-up
      ["sub_topup_from", "DATE NULL AFTER sub_topup"],                        // Show from (empty = straight away)
      ["sub_topup_until", "DATE NULL AFTER sub_topup_from"],                  // Show until (empty = until switched off)
      ["sub_size", "VARCHAR(40) NULL AFTER sub_topup_until"],                 // e.g. "16 oz" - shown on the top-up card
      ["sub_size_fr", "VARCHAR(40) NULL AFTER sub_size"],
      ["sub_name_fr", "VARCHAR(150) NULL AFTER sub_size_fr"],                  // French name (empty = English name)
    ])),
    ...(await addColumns(conn, "sub_order", [["topup_amount", "DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER subtotal"]])),
    ...(await addColumns(conn, "sub_order_item", [["added_via", "VARCHAR(5) NOT NULL DEFAULT 'PLAN' AFTER unit_price"]])),
  ];
  const [pk] = await conn.query(`SELECT COUNT(*) AS n FROM information_schema.STATISTICS
                                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sub_order_item' AND INDEX_NAME = 'PRIMARY' AND COLUMN_NAME = 'added_via'`);
  if (!Number(pk[0].n)) {
    await conn.query("ALTER TABLE sub_order_item DROP PRIMARY KEY, ADD PRIMARY KEY (org_id, order_id, product_id, added_via)");
    added.push("sub_order_item primary key");
  }
  await conn.query(`CREATE TABLE IF NOT EXISTS sub_topup_log (
    log_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    org_id VARCHAR(5) NOT NULL,
    product_id VARCHAR(15) NOT NULL,
    product_name VARCHAR(150) NULL,
    change_text VARCHAR(500) NOT NULL,
    changed_by VARCHAR(100) NOT NULL,
    changed_by_name VARCHAR(150) NULL,
    changed_date DATETIME NOT NULL,
    KEY ix_topup_log (org_id, changed_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  console.log(`020_meal_topups: ${added.length ? `added ${added.join(", ")}` : "OK"}`);
};
