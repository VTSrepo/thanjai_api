// Holiday Packages page (/holiday): tables + starting data. Called by run.js; safe to run again.
const { PACKAGES, DISHES, ADDONS, SETTINGS, LABEL_FR } = require("../common/holiday_seed");

const TABLES = [
  `CREATE TABLE IF NOT EXISTS hol_settings (
    org_id VARCHAR(5) NOT NULL PRIMARY KEY,
    ordering_open VARCHAR(1) NOT NULL DEFAULT 'Y',
    offer_name VARCHAR(60) NULL, offer_name_fr VARCHAR(60) NULL, discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    first_pickup DATE NOT NULL, last_pickup DATE NOT NULL,
    closed_dates VARCHAR(1000) NULL,               -- YYYY-MM-DD, comma separated: no pickups
    day_start VARCHAR(5) NOT NULL, day_end VARCHAR(5) NOT NULL, slot_minutes INT NOT NULL DEFAULT 30,
    notice_hours INT NOT NULL DEFAULT 24,
    max_orders_per_day INT NOT NULL DEFAULT 0,     -- 0 = no limit
    taxable VARCHAR(1) NOT NULL DEFAULT 'Y', gst_rate DECIMAL(6,3) NOT NULL, qst_rate DECIMAL(6,3) NOT NULL,
    pickup_address VARCHAR(300) NULL,
    phone VARCHAR(30) NULL, whatsapp_number VARCHAR(30) NULL, contact_email VARCHAR(150) NULL, notify_email VARCHAR(300) NULL,
    menu_version INT NOT NULL DEFAULT 5,           -- 2 = revised menu of Dec 23, 3 = see upgradePicks, 4 = see upgradeTopups, 5 = see upgradeServes
    updated_by VARCHAR(100) NULL, updated_date DATETIME NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS hol_dish (
    org_id VARCHAR(5) NOT NULL, dish_id VARCHAR(60) NOT NULL,
    dish_name VARCHAR(100) NOT NULL, dish_name_fr VARCHAR(100) NULL, category VARCHAR(20) NOT NULL, diet VARCHAR(1) NOT NULL DEFAULT 'V',
    costly VARCHAR(1) NOT NULL DEFAULT 'N',        -- Y = counts toward the package's costly limit per course (shown as Premium)
    status VARCHAR(1) NOT NULL DEFAULT 'A',        -- A available, S sold out
    sort_order INT NOT NULL DEFAULT 0,
    updated_by VARCHAR(100) NULL, updated_date DATETIME NULL,
    PRIMARY KEY (org_id, dish_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS hol_package (
    org_id VARCHAR(5) NOT NULL, package_id VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL, name_fr VARCHAR(100) NULL, tagline VARCHAR(150) NULL, serves VARCHAR(20) NOT NULL DEFAULT '', -- people, as 5–6; empty = not shown
    price_veg DECIMAL(10,2) NOT NULL, price_nonveg DECIMAL(10,2) NOT NULL, -- regular prices
    offer_veg DECIMAL(10,2) NULL, offer_nonveg DECIMAL(10,2) NULL, -- holiday prices; NULL = regular price less hol_settings.discount_pct
    quantities VARCHAR(500) NULL, quantities_fr VARCHAR(500) NULL, included VARCHAR(300) NULL, included_fr VARCHAR(300) NULL,
    max_costly_veg INT NULL, max_costly_nonveg INT NULL, -- costly dishes a customer may choose in each course; NULL = no limit
    menu LONGTEXT NOT NULL,                        -- JSON {V:[{key,label,label_fr,choose,mode,dishes:[dish_id]}],N:[...]}; mode qty = pieces, box = containers
    status VARCHAR(1) NOT NULL DEFAULT 'A', sort_order INT NOT NULL DEFAULT 0,
    updated_by VARCHAR(100) NULL, updated_date DATETIME NULL,
    PRIMARY KEY (org_id, package_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS hol_addon (
    addon_id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, org_id VARCHAR(5) NOT NULL,
    addon_name VARCHAR(100) NOT NULL, addon_name_fr VARCHAR(100) NULL, category VARCHAR(20) NOT NULL DEFAULT 'other', size VARCHAR(40) NOT NULL, size_fr VARCHAR(40) NULL,
    price DECIMAL(10,2) NOT NULL, diet VARCHAR(1) NOT NULL DEFAULT 'V', status VARCHAR(1) NOT NULL DEFAULT 'A', sort_order INT NOT NULL DEFAULT 0,
    updated_by VARCHAR(100) NULL, updated_date DATETIME NULL, KEY ix_hol_addon (org_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS hol_order (
    order_id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, org_id VARCHAR(5) NOT NULL,
    order_no VARCHAR(20) NULL, token VARCHAR(40) NOT NULL,
    status VARCHAR(1) NOT NULL DEFAULT 'P',        -- P awaiting payment, C confirmed, K preparing, D picked up, X cancelled, E not paid (expired)
    pay_status VARCHAR(1) NOT NULL DEFAULT 'P',    -- P pending, S paid, R refunded
    pay_mode VARCHAR(10) NOT NULL,                 -- live | test (Stripe test key) | mock
    pay_ref VARCHAR(200) NULL, pay_intent VARCHAR(100) NULL, card_brand VARCHAR(20) NULL, card_last4 VARCHAR(4) NULL, receipt_url VARCHAR(500) NULL,
    full_name VARCHAR(150) NOT NULL, phone VARCHAR(30) NOT NULL, email VARCHAR(150) NOT NULL, whatsapp_ok VARCHAR(1) NOT NULL DEFAULT 'N',
    event_date DATE NOT NULL, event_time VARCHAR(5) NOT NULL, pickup_date DATE NOT NULL, pickup_time VARCHAR(5) NOT NULL,
    lang VARCHAR(2) NOT NULL DEFAULT 'en',         -- language of the customer's messages: en | fr
    requests VARCHAR(2000) NULL, staff_note VARCHAR(1000) NULL,
    items LONGTEXT NOT NULL,                       -- JSON snapshot of packages, dishes and prices as ordered
    addons LONGTEXT NULL,                          -- JSON snapshot of the top-ups; their amount is part of regular_amount and subtotal
    regular_amount DECIMAL(10,2) NOT NULL, discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0, subtotal DECIMAL(10,2) NOT NULL,
    gst_amount DECIMAL(10,2) NOT NULL DEFAULT 0, qst_amount DECIMAL(10,2) NOT NULL DEFAULT 0, total DECIMAL(10,2) NOT NULL,
    mail_status VARCHAR(200) NULL, staff_mail_status VARCHAR(200) NULL, wa_status VARCHAR(200) NULL,
    created_date DATETIME NOT NULL, paid_date DATETIME NULL, updated_by VARCHAR(100) NULL, updated_date DATETIME NULL,
    UNIQUE KEY ux_hol_order_no (org_id, order_no), KEY ix_hol_order_date (org_id, pickup_date, status), KEY ix_hol_order_ref (pay_ref)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 AUTO_INCREMENT=1001`,
];

/** The first test version (22 Dec) had delivery and English only: bring its tables to pickup + French, keeping the data. */
async function upgradePreview(conn) {
  const [rows] = await conn.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'hol\\_%'");
  const has = (t, c) => rows.some((r) => r.t.toLowerCase() === t && r.c.toLowerCase() === c);
  if (!has("hol_settings", "first_delivery")) return false;
  await conn.query(`ALTER TABLE hol_settings CHANGE first_delivery first_pickup DATE NOT NULL, CHANGE last_delivery last_pickup DATE NOT NULL,
    ADD COLUMN offer_name_fr VARCHAR(60) NULL AFTER offer_name, ADD COLUMN pickup_address VARCHAR(300) NULL AFTER qst_rate`);
  await conn.query("ALTER TABLE hol_dish ADD COLUMN dish_name_fr VARCHAR(100) NULL AFTER dish_name");
  await conn.query(`ALTER TABLE hol_package ADD COLUMN name_fr VARCHAR(100) NULL AFTER name, ADD COLUMN quantities_fr VARCHAR(500) NULL AFTER quantities, ADD COLUMN included_fr VARCHAR(300) NULL AFTER included`);
  await conn.query(`ALTER TABLE hol_order CHANGE delivery_date pickup_date DATE NOT NULL, CHANGE delivery_time pickup_time VARCHAR(5) NOT NULL, ADD COLUMN lang VARCHAR(2) NOT NULL DEFAULT 'en',
    MODIFY address VARCHAR(300) NULL, MODIFY city VARCHAR(100) NULL, MODIFY postal_code VARCHAR(10) NULL`);
  const S = SETTINGS;
  await conn.query("UPDATE hol_settings SET offer_name_fr = ?, pickup_address = ?, phone = ?, contact_email = ?, day_start = ?, day_end = ?, closed_dates = IF(IFNULL(closed_dates, '') = '', ?, closed_dates)",
    [S.offer_name_fr, S.pickup_address, S.phone, S.contact_email, S.day_start, S.day_end, S.closed_dates]);
  for (const d of DISHES) await conn.query("UPDATE hol_dish SET dish_name_fr = ? WHERE dish_id = ?", [d.dish_name_fr, d.dish_id]);
  for (const p of PACKAGES) await conn.query("UPDATE hol_package SET name_fr = ?, quantities_fr = ?, included_fr = ? WHERE package_id = ?", [p.name_fr, p.quantities_fr, p.included_fr, p.package_id]);
  const [packs] = await conn.query("SELECT org_id, package_id, menu FROM hol_package");
  for (const p of packs) {
    const menu = JSON.parse(p.menu);
    [...menu.V, ...menu.N].forEach((g) => { g.label_fr = g.label_fr || LABEL_FR[g.label] || g.label; });
    const rice = menu.V.find((g) => g.key === "rice");
    if (p.package_id === "FAMILY" && rice && !rice.dishes.includes("vegetable-biryani")) rice.dishes.unshift("vegetable-biryani");
    await conn.query("UPDATE hol_package SET menu = ? WHERE org_id = ? AND package_id = ?", [JSON.stringify(menu), p.org_id, p.package_id]);
  }
  return true;
}

/** Second release: costly dishes, breads and desserts by quantity, Main Course, Chapathi, top-ups, 11:30-21:30. Runs once; edits made in the admin stay. */
async function upgradeOptions(conn) {
  const [cols] = await conn.query("SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hol_dish'");
  if (!cols.length || cols.some((x) => x.c.toLowerCase() === "costly")) return false;
  const add = (sql) => conn.query(sql).catch((e) => { if (e.code !== "ER_DUP_FIELDNAME") throw e; }); // repeatable if a run was interrupted
  await add("ALTER TABLE hol_package ADD COLUMN max_costly_veg INT NULL AFTER included_fr, ADD COLUMN max_costly_nonveg INT NULL AFTER max_costly_veg");
  await add("ALTER TABLE hol_order ADD COLUMN addons LONGTEXT NULL AFTER items");
  const chapathi = DISHES.find((d) => d.dish_id === "chapathi");
  await conn.query(`INSERT IGNORE INTO hol_dish (org_id, dish_id, dish_name, dish_name_fr, category, diet, sort_order) SELECT DISTINCT org_id, ?, ?, ?, 'bread', 'V', ? FROM hol_package`,
    [chapathi.dish_id, chapathi.dish_name, chapathi.dish_name_fr, chapathi.sort_order]);
  const [packs] = await conn.query("SELECT org_id, package_id, menu, quantities, quantities_fr FROM hol_package");
  for (const p of packs) {
    const menu = JSON.parse(p.menu); const seed = PACKAGES.find((x) => x.package_id === p.package_id);
    for (const g of [...menu.V, ...menu.N]) {
      if (g.key === "rice") { g.label = "Main Course"; g.label_fr = LABEL_FR["Main Course"]; }
      if (g.key === "bread" || g.key === "dessert") {
        g.mode = "qty";
        if (seed) g.choose = seed.menu.V.find((x) => x.key === g.key).choose;
        if (g.key === "dessert") { g.label = "Dessert"; g.label_fr = "Dessert"; }
        if (g.key === "bread" && !g.dishes.includes("chapathi")) g.dishes.push("chapathi");
      }
    }
    const en = String(p.quantities || "").replace(/(\d+) naans?\b/g, "$1 breads").replace(/(\d+) gulab jamuns?\b/g, "$1 dessert portions");
    const fr = String(p.quantities_fr || "").replace(/(\d+) naans?\b/g, "$1 pains").replace(/(\d+) gulab jamuns?\b/g, "$1 portions de dessert");
    await conn.query("UPDATE hol_package SET menu = ?, quantities = ?, quantities_fr = ?, max_costly_veg = ?, max_costly_nonveg = ? WHERE org_id = ? AND package_id = ?",
      [JSON.stringify(menu), en || null, fr || null, seed ? seed.max_costly_veg : null, seed ? seed.max_costly_nonveg : null, p.org_id, p.package_id]);
  }
  await conn.query("UPDATE hol_settings SET day_start = ?, day_end = ?", [SETTINGS.day_start, SETTINGS.day_end]);
  // last on purpose: this column marks the upgrade as done
  await conn.query("ALTER TABLE hol_dish ADD COLUMN costly VARCHAR(1) NOT NULL DEFAULT 'N' AFTER diet");
  return true;
}

/** Fourth release: picks, grams, 8 curries in Ultimate, Potato Bonda, Moong Dal Halwa (was Ashoka), top-ups by course with new sizes. Changes only these things, so edits made in the admin stay. */
const TOPUP_PRICES = ["Vegetable Samosa", "Chicken Samosa", "Veg Pakora", "Plain Naan", "Butter Naan", "Garlic Naan", "Chapathi", "Parotta", "Gulab Jamun", "Rasmalai", "Carrot Halwa", "Moong Dal Halwa", "Kesari"];
async function upgradePicks(conn, orgs) {
  for (const { org_id } of orgs) {
    const [[s]] = await conn.query("SELECT menu_version FROM hol_settings WHERE org_id = ?", [org_id]);
    if (!s || s.menu_version >= 3) continue;
    await conn.beginTransaction();
    try {
      const bonda = DISHES.find((d) => d.dish_id === "potato-bonda"); const halwa = DISHES.find((d) => d.dish_id === "moong-dal-halwa");
      await conn.query("INSERT IGNORE INTO hol_dish SET ?", [{ org_id, ...bonda }]);
      await conn.query("UPDATE hol_dish SET dish_name = ?, dish_name_fr = ? WHERE org_id = ? AND dish_id = 'ashoka'", [halwa.dish_name, halwa.dish_name_fr, org_id]); // same dish: keeps its place and costly mark
      const [packs] = await conn.query("SELECT package_id, menu, quantities, quantities_fr FROM hol_package WHERE org_id = ? AND package_id IN (?)", [org_id, PACKAGES.map((p) => p.package_id)]);
      for (const p of packs) {
        const menu = JSON.parse(p.menu); const app = menu.V.find((g) => g.key === "appetizer");
        if (app) { const at = app.dishes.indexOf("veg-pakora"); app.dishes = app.dishes.filter((d) => d !== "veg-pakora" && d !== "potato-bonda"); app.dishes.splice(at < 0 ? app.dishes.length : at, 0, "potato-bonda"); }
        const more = p.package_id === "ULTIMATE";
        if (more) [...menu.V, ...menu.N].forEach((g) => { if (g.key === "curry" && g.choose === 6) g.choose = 8; });
        const en = String(p.quantities || "").replace("appetizer pieces", "appetizer picks").replace(/(\d) ml\b/g, "$1 g"); const fr = String(p.quantities_fr || "").replace("bouchées en entrée", "choix d’entrées").replace(/(\d) ml\b/g, "$1 g");
        await conn.query("UPDATE hol_package SET menu = ?, quantities = ?, quantities_fr = ? WHERE org_id = ? AND package_id = ?", [JSON.stringify(menu), more ? en.replace("6 curries", "8 curries") : en, more ? fr.replace("6 caris", "8 caris") : fr, org_id, p.package_id]);
      }
      const [old] = await conn.query("SELECT addon_id, addon_name FROM hol_addon WHERE org_id = ? ORDER BY addon_id", [org_id]);
      for (const a of ADDONS) {
        const same = old.find((x) => x.addon_name === a.addon_name); const { price, category, size, size_fr, sort_order } = a;
        if (same) await conn.query("UPDATE hol_addon SET ? WHERE addon_id = ?", [{ category, size, size_fr, sort_order, ...(TOPUP_PRICES.includes(a.addon_name) ? { price } : {}) }, same.addon_id]);
        else await conn.query("INSERT INTO hol_addon SET ?", [{ org_id, ...a }]);
      }
      await conn.query("UPDATE hol_settings SET menu_version = 3 WHERE org_id = ?", [org_id]);
      await conn.commit();
    } catch (e) { await conn.rollback(); throw e; }
  }
}

/** Sixth release: how many people each package serves (Dec 24). Touches nothing else. */
async function upgradeServes(conn, orgs) {
  let done = false;
  for (const { org_id } of orgs) {
    const [[s]] = await conn.query("SELECT menu_version FROM hol_settings WHERE org_id = ?", [org_id]);
    if (!s || s.menu_version >= 5) continue;
    for (const p of PACKAGES) await conn.query("UPDATE hol_package SET serves = ? WHERE org_id = ? AND package_id = ?", [p.serves, org_id, p.package_id]);
    await conn.query("UPDATE hol_settings SET menu_version = 5 WHERE org_id = ?", [org_id]); done = true;
  }
  return done;
}

/** Fifth release: the other package dishes become top-ups without a price (hidden until one is entered); Chicken Samosa per piece. */
async function upgradeTopups(conn, orgs) {
  let done = false;
  for (const { org_id } of orgs) {
    const [[s]] = await conn.query("SELECT menu_version FROM hol_settings WHERE org_id = ?", [org_id]);
    if (!s || s.menu_version >= 4) continue;
    await conn.beginTransaction();
    try {
      const [old] = await conn.query("SELECT addon_id, addon_name FROM hol_addon WHERE org_id = ? ORDER BY addon_id", [org_id]);
      for (const a of ADDONS) {
        const same = old.find((x) => x.addon_name === a.addon_name);
        if (same) await conn.query("UPDATE hol_addon SET sort_order = ? WHERE addon_id = ?", [a.sort_order, same.addon_id]); else await conn.query("INSERT INTO hol_addon SET ?", [{ org_id, ...a }]);
      }
      const samosa = ADDONS.find((a) => a.addon_name === "Chicken Samosa");
      await conn.query("UPDATE hol_addon SET size = ?, size_fr = ?, price = ? WHERE org_id = ? AND addon_name = ? AND size = '10 pcs'", [samosa.size, samosa.size_fr, samosa.price, org_id, samosa.addon_name]);
      await conn.query("UPDATE hol_settings SET menu_version = 4 WHERE org_id = ?", [org_id]);
      await conn.commit(); done = true;
    } catch (e) { await conn.rollback(); throw e; }
  }
  return done;
}

/** Third release: revised menu, prices and top-ups of Dec 23. Runs once. What is no longer sold is hidden, not deleted. */
async function upgradeMenu(conn, orgs, hadAddons) {
  const [cols] = await conn.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('hol_settings', 'hol_package')");
  const has = (c) => cols.some((x) => x.c.toLowerCase() === c);
  if (has("menu_version")) return false;
  if (!has("offer_veg")) await conn.query("ALTER TABLE hol_package ADD COLUMN offer_veg DECIMAL(10,2) NULL AFTER price_nonveg, ADD COLUMN offer_nonveg DECIMAL(10,2) NULL AFTER offer_veg");
  for (const { org_id } of orgs) {
    const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM hol_settings WHERE org_id = ?", [org_id]);
    if (!Number(n)) continue; // not set up yet: gets the starting data below
    const who = { updated_by: "migration", updated_date: new Date() };
    for (const d of DISHES) await conn.query("INSERT INTO hol_dish SET ? ON DUPLICATE KEY UPDATE sort_order = ?", [{ org_id, ...d }, d.sort_order]);
    await conn.query("UPDATE hol_package SET status = 'I' WHERE org_id = ? AND package_id NOT IN (?)", [org_id, PACKAGES.map((p) => p.package_id)]);
    for (const p of PACKAGES) { const v = { ...p, menu: JSON.stringify(p.menu), status: "A", ...who }; await conn.query("INSERT INTO hol_package SET ? ON DUPLICATE KEY UPDATE ?", [{ org_id, ...v }, v]); }
    if (hadAddons) {
      const [old] = await conn.query("SELECT addon_id, addon_name FROM hol_addon WHERE org_id = ? ORDER BY addon_id", [org_id]);
      await conn.query("UPDATE hol_addon SET status = 'I', sort_order = 900 + addon_id WHERE org_id = ?", [org_id]);
      for (const a of ADDONS) {
        const same = old.find((x) => x.addon_name === a.addon_name); const v = { ...a, status: "A", ...who };
        if (same) await conn.query("UPDATE hol_addon SET ? WHERE addon_id = ?", [v, same.addon_id]); else await conn.query("INSERT INTO hol_addon SET ?", [{ org_id, ...v }]);
      }
    }
    await conn.query("UPDATE hol_settings SET offer_name = ?, offer_name_fr = ?, discount_pct = ? WHERE org_id = ?", [SETTINGS.offer_name, SETTINGS.offer_name_fr, SETTINGS.discount_pct, org_id]);
  }
  // last on purpose: this column marks the upgrade as done
  await conn.query("ALTER TABLE hol_settings ADD COLUMN menu_version INT NOT NULL DEFAULT 5");
  return true;
}

module.exports = async function holiday(conn, orgs) {
  let upgraded = await upgradePreview(conn);
  upgraded = (await upgradeOptions(conn)) || upgraded;
  const [[{ hadAddons }]] = await conn.query("SELECT COUNT(*) AS hadAddons FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hol_addon'");
  for (const t of TABLES) await conn.query(t);
  const [[{ hasCourse }]] = await conn.query("SELECT COUNT(*) AS hasCourse FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hol_addon' AND COLUMN_NAME = 'category'");
  if (!Number(hasCourse)) await conn.query("ALTER TABLE hol_addon ADD COLUMN category VARCHAR(20) NOT NULL DEFAULT 'other' AFTER addon_name_fr");
  upgraded = (await upgradeMenu(conn, orgs, Number(hadAddons))) || upgraded;
  await upgradePicks(conn, orgs);
  upgraded = (await upgradeTopups(conn, orgs)) || upgraded || !Number(hasCourse);
  upgraded = (await upgradeServes(conn, orgs)) || upgraded;
  let seeded = 0;
  for (const { org_id } of orgs) {
    if (!Number(hadAddons)) for (const a of ADDONS) await conn.query("INSERT INTO hol_addon SET ?", [{ org_id, ...a }]);
    // settings row = marker: starting data is loaded once, so packages or dishes deleted later never come back
    const [s] = await conn.query("INSERT IGNORE INTO hol_settings SET ?", [{ org_id, ...SETTINGS, updated_by: "migration", updated_date: new Date() }]);
    if (!s.affectedRows) continue;
    for (const d of DISHES) await conn.query("INSERT IGNORE INTO hol_dish SET ?", [{ org_id, ...d }]);
    for (const p of PACKAGES) await conn.query("INSERT IGNORE INTO hol_package SET ?", [{ org_id, ...p, menu: JSON.stringify(p.menu) }]);
    for (const code of ["HOL_ORDERS", "HOL_SETUP"]) {
      await conn.query(`INSERT IGNORE INTO role_screen (org_id, role_id, screen_code, can_edit)
                        SELECT org_id, role_id, ?, 'Y' FROM role_master WHERE org_id = ? AND role_id = 'OPS'`, [code, org_id]);
    }
    seeded++;
  }
  console.log(`018_holiday: ${seeded ? `packages, dishes and settings created for ${seeded} organisation(s)` : upgraded ? "updated to the latest version" : "OK"}`);
};
