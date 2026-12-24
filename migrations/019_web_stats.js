/** 019: visitor counts of the websites (stats/app.js). Two own tables, nothing existing is changed. */
module.exports = async function webStats(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS web_event (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, site VARCHAR(30) NOT NULL, event VARCHAR(20) NOT NULL, detail VARCHAR(40) NOT NULL DEFAULT '',
    day DATE NOT NULL, hour TINYINT NOT NULL, visitor CHAR(16) NOT NULL, lang CHAR(2) NOT NULL, device CHAR(1) NOT NULL, source VARCHAR(40) NOT NULL,
    KEY ix_site_day (site, day, event)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await conn.query("CREATE TABLE IF NOT EXISTS web_salt (day DATE PRIMARY KEY, salt CHAR(32) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  console.log("019_web_stats: OK");
};
