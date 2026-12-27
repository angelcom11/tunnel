'use strict';
// 🚇 터널관리 — MySQL 연결 풀 + 스키마 (굴착관리도와 다른 DB: 기본 gtx_tunnel)
const mysql = require('mysql2/promise');

const env = process.env;
const dbConfig = {
  host: env.DB_HOST || 'MySQL',
  port: +env.DB_PORT || 3306,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME || 'gtx_tunnel',
  // MySQL 8+ 기본 인증(caching_sha2_password)은 TLS 연결이 필요함 → MySQL 자체 서명 인증서로 암호화 연결.
  // DB는 같은 도커 네트워크 안(밖으로 나가지 않음)이라 인증서 검증은 생략 — 굴착관리도와 같은 방식, DB_SSL=0 이면 끔
  ...(env.DB_SSL === '0' ? {} : { ssl: { rejectUnauthorized: false } }),
};

const pool = mysql.createPool({
  ...dbConfig,
  connectionLimit: 10,
  dateStrings: true,
  decimalNumbers: true,
  charset: 'utf8mb4',
  timezone: '+09:00',
});

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS projects (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(200) NOT NULL UNIQUE COMMENT '공사명 (예: GTX B2-2공구)',
    demo TINYINT(1) NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ${T} COMMENT='공사명'`,
  // 현장 — 도면 서비스의 현장 폴더(sites/<id>)와 같은 번호
  `CREATE TABLE IF NOT EXISTS sites (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    project_id INT UNSIGNED NULL COMMENT '공사명',
    code VARCHAR(40) NOT NULL UNIQUE COMMENT '현장 코드',
    name VARCHAR(200) NOT NULL COMMENT '표시 이름 = 공사명 + 현장명',
    part_name VARCHAR(200) NOT NULL DEFAULT '' COMMENT '현장명 (예: 작업구#3)',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    demo TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_sites_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE RESTRICT
  ) ${T} COMMENT='현장'`,
  `CREATE TABLE IF NOT EXISTS users (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    site_id INT UNSIGNED NULL COMMENT 'NULL = 전체 관리자·공사 관리자',
    project_id INT UNSIGNED NULL COMMENT '공사 관리자의 공사명',
    demo TINYINT(1) NOT NULL DEFAULT 0,
    username VARCHAR(40) NOT NULL UNIQUE,
    password_hash VARCHAR(100) NOT NULL,
    display_name VARCHAR(60) NOT NULL DEFAULT '',
    phone VARCHAR(40) NOT NULL DEFAULT '',
    email VARCHAR(120) NOT NULL DEFAULT '',
    role ENUM('admin','pmanager','manager','worker','demo') NOT NULL DEFAULT 'worker' COMMENT 'admin=전체관리자, pmanager=공사관리자, manager=현장관리자, worker=작업자',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    approved TINYINT(1) NOT NULL DEFAULT 1 COMMENT '0 = 직원 등록 후 승인 대기',
    must_change_pw TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_users_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE,
    CONSTRAINT fk_users_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
  ) ${T} COMMENT='사용자'`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    site_id INT UNSIGNED NULL,
    user_id INT UNSIGNED NULL,
    username VARCHAR(40) NOT NULL DEFAULT '',
    action VARCHAR(40) NOT NULL,
    detail VARCHAR(1000) NOT NULL DEFAULT '',
    ip VARCHAR(45) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_site_time (site_id, created_at)
  ) ${T} COMMENT='작업 이력'`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    k VARCHAR(50) NOT NULL PRIMARY KEY,
    v TEXT NOT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ${T} COMMENT='전체 설정 (지적도 키·아이콘·텔레그램·굴착관리 연동 주소/키)'`,
  // 🔗 굴착관리 연동: 현장마다 연결한 굴착관리도 현장 코드 + 마지막으로 가져온 방향·누계 굴진 (터널에 놓는 STA·방향은 프로젝트마다 도면 서비스 extra.json)
  `CREATE TABLE IF NOT EXISTS exc_link (
    site_id INT UNSIGNED NOT NULL PRIMARY KEY,
    exec_code VARCHAR(40) NOT NULL DEFAULT '' COMMENT '굴착관리도 현장 코드',
    exec_name VARCHAR(200) NOT NULL DEFAULT '' COMMENT '굴착관리도 현장 이름(가져올 때 갱신)',
    dirs MEDIUMTEXT NULL COMMENT '방향 JSON [{k,title,name,staStart{u,l},lenU,lenL,last}]',
    fetched_at DATETIME NULL,
    error VARCHAR(300) NOT NULL DEFAULT '',
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_exc_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
  ) ${T} COMMENT='굴착관리 연동'`,
];

async function waitForDb(tries = 30) {
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); return; }
    catch (e) {
      if (i >= tries) throw e;
      console.log(`DB 연결 대기 중 (${i}/${tries}): ${e.code || e.message}`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}
async function migrate() {
  await waitForDb();
  for (const sql of SCHEMA) await pool.query(sql);
}

// '…공구 현장명' → 공사명 / 현장명
function splitSiteName(name) {
  const n = String(name || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const m = n.match(/^(.*?공구)\s*(.*)$/);
  if (m && m[2]) return { project: m[1].trim(), part: m[2].trim() };
  return { project: n || '공사명 없음', part: '' };
}
// sites.name(표시용) = 공사명 + 현장명
async function syncSiteNames(c, siteId) {
  const w = siteId ? ' WHERE s.id = ?' : '';
  await c.query(`UPDATE sites s JOIN projects p ON p.id = s.project_id
    SET s.name = TRIM(CONCAT(p.name, IF(s.part_name = '', '', CONCAT(' ', s.part_name))))${w}`, siteId ? [siteId] : []);
}
async function tx(fn) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

module.exports = { pool, dbConfig, migrate, tx, syncSiteNames, splitSiteName };
