'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const { PUBLIC_DIR, IS_VERCEL, SCHEMA_PATH, DB_CONFIG, INITIAL_MENU, INITIAL_USERS } = require('./config');
const { normalizeKey, generateMemberCode, hashPassword } = require('./helpers');

let _pool = null;
const pool = {
  isReady: () => Boolean(_pool),
  query: (...args) => _pool.query(...args),
  getConnection: (...args) => _pool.getConnection(...args)
};

async function ensureColumn(table, column, definition) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [DB_CONFIG.database, table, column]
  );
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function initDatabase() {
  const safeDb = String(DB_CONFIG.database || 'gallory_naic').replace(/[^a-zA-Z0-9_]/g, '');
  if (!safeDb || ['sys', 'mysql', 'information_schema', 'performance_schema'].includes(safeDb.toLowerCase())) {
    const err = new Error(`DB_NAME cannot be "${safeDb || '(empty)'}" (system database). Change DB_NAME to "gallory_naic" or "test".`);
    err.code = 'INVALID_DB_NAME';
    throw err;
  }
  let adminConn;
  try {
    adminConn = await mysql.createConnection({
      ...DB_CONFIG,
      database: safeDb
    });
  } catch (err) {
    if (err && err.code === 'ER_BAD_DB_ERROR') {
      const { database: _omit, ...noDb } = DB_CONFIG;
      adminConn = await mysql.createConnection(noDb);
      await adminConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${safeDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      await adminConn.query(`USE \`${safeDb}\``);
    } else {
      throw err;
    }
  }
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8')
    .replace(/CREATE\s+DATABASE[\s\S]*?;\s*/i, '')
    .replace(/USE\s+`?gallory_naic`?\s*;\s*/i, '');
  const statements = schemaSql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('--'));
  for (const stmt of statements) {
    await adminConn.query(stmt);
  }
  await adminConn.end();

  _pool = mysql.createPool({
    ...DB_CONFIG,
    database: safeDb,
    waitForConnections: true,
    connectionLimit: IS_VERCEL ? 3 : 10
  });

  // Safe migrations for existing gallory_naic tables
  await ensureColumn('menu_items', 'image_url', "VARCHAR(255) NOT NULL DEFAULT '' AFTER description");
  await ensureColumn('sessions', 'user_id', 'INT NULL AFTER token');
  await ensureColumn('sessions', 'email', 'VARCHAR(190) NULL AFTER role');
  await ensureColumn('preorders', 'order_type', "ENUM('pickup', 'dinein') NOT NULL DEFAULT 'pickup' AFTER pickup_time");
  await ensureColumn('preorders', 'guest_count', 'INT NOT NULL DEFAULT 1 AFTER order_type');
  await ensureColumn('preorders', 'reserved_chairs', "VARCHAR(255) NOT NULL DEFAULT '' AFTER guest_count");
  await ensureColumn('preorders', 'payment_method', "ENUM('pickup', 'gcash') NOT NULL DEFAULT 'pickup' AFTER reserved_chairs");
  await ensureColumn('preorders', 'payment_status', "ENUM('unpaid', 'pending_verification', 'paid') NOT NULL DEFAULT 'unpaid' AFTER payment_method");
  await ensureColumn('preorders', 'payment_proof_url', "VARCHAR(255) NOT NULL DEFAULT '' AFTER payment_status");
  await ensureColumn('preorders', 'gcash_ref', "VARCHAR(64) NOT NULL DEFAULT '' AFTER payment_proof_url");
  await ensureColumn('customers', 'card_number', 'INT NOT NULL DEFAULT 1 AFTER stamps');
  await ensureColumn('customers', 'waffle_claimed', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER card_number');
  await ensureColumn('visitors', 'device_hash', 'VARCHAR(64) NULL AFTER visitor_id');
  await ensureColumn('visitors', 'device_type', "ENUM('mobile', 'tablet', 'desktop') NOT NULL DEFAULT 'desktop' AFTER device_hash");
  await ensureColumn('visitors', 'ip_address', "VARCHAR(64) NOT NULL DEFAULT '' AFTER device_type");
  await ensureColumn('visitors', 'user_agent', "VARCHAR(255) NOT NULL DEFAULT '' AFTER ip_address");
  await ensureColumn('visitors', 'visit_count', 'INT NOT NULL DEFAULT 1 AFTER user_agent');
  await pool.query(
    "ALTER TABLE piercing_calendar MODIFY COLUMN status ENUM('open', 'closed', 'store_closed') NOT NULL DEFAULT 'open'"
  ).catch(() => {});

  // Drop old staff_users if unused? Keep harmlessly or drop to avoid confusion in phpMyAdmin.
  await pool.query('DROP TABLE IF EXISTS staff_users');

  // Clear image_url pointing to deleted old files (skip on Vercel ephemeral filesystem)
  if (!IS_VERCEL) {
    const [allMenu] = await pool.query('SELECT id, image_url FROM menu_items');
    for (const m of allMenu) {
      if (m.image_url) {
        const fullPath = path.join(PUBLIC_DIR, m.image_url.replace(/^\//, ''));
        if (!fs.existsSync(fullPath)) {
          await pool.query("UPDATE menu_items SET image_url = '' WHERE id = ?", [m.id]);
        }
      }
    }
  }

  for (const row of INITIAL_MENU) {
    const imgUrl = `images/menu/${row[0]}.jpg`;
    await pool.query(
      `INSERT IGNORE INTO menu_items (id, name, category, price, earns_stamp, description, image_url, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row[0], row[1], row[2], row[3], row[4], row[5], imgUrl, row[6]]
    );
    await pool.query(
      "UPDATE menu_items SET image_url = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')",
      [imgUrl, row[0]]
    );
  }

  for (const [fullName, email, password, role, status] of INITIAL_USERS) {
    const { salt, hash } = hashPassword(password);
    const cKey = role === 'customer' ? normalizeKey(fullName) : null;
    await pool.query(
      `INSERT IGNORE INTO users (full_name, email, password_salt, password_hash, role, status, customer_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [fullName, email.toLowerCase(), salt, hash, role, status, cKey]
    );
    if (cKey) {
      await ensureCustomer(pool, fullName);
    }
  }

  console.log(`MySQL connected: ${DB_CONFIG.database}@${DB_CONFIG.host}:${DB_CONFIG.port}`);
}

async function ensureCustomer(conn, displayName, explicitKey = null) {
  const clean = String(displayName || '').trim();
  const key = explicitKey ? String(explicitKey).trim() : normalizeKey(clean);
  if (!key) return null;
  let [rows] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [key]);
  if (rows.length > 0) return rows[0];

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateMemberCode();
    const [dup] = await conn.query(
      'SELECT 1 FROM customers WHERE member_code = ? UNION SELECT 1 FROM stamp_card_archives WHERE member_code = ? LIMIT 1',
      [code, code]
    );
    if (dup.length > 0) continue;
    try {
      await conn.query(
        'INSERT INTO customers (customer_key, display_name, member_code) VALUES (?, ?, ?)',
        [key, clean, code]
      );
      break;
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') {
        [rows] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [key]);
        if (rows.length > 0) return rows[0];
        if (attempt === 9) throw err;
        continue;
      }
      throw err;
    }
  }
  [rows] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [key]);
  return rows[0];
}

async function allocateUniqueCustomerKey(conn, fullName, excludeUserId = null) {
  const base = normalizeKey(fullName) || 'member';
  const [taken] = await conn.query(
    excludeUserId
      ? "SELECT id FROM users WHERE role = 'customer' AND customer_key = ? AND id != ? LIMIT 1"
      : "SELECT id FROM users WHERE role = 'customer' AND customer_key = ? LIMIT 1",
    excludeUserId ? [base, excludeUserId] : [base]
  );
  if (taken.length === 0) return base;
  for (let i = 0; i < 10; i++) {
    const candidate = `${base.slice(0, 118)}-${crypto.randomBytes(3).toString('hex')}`;
    const [dup] = await conn.query(
      'SELECT 1 FROM users WHERE customer_key = ? UNION SELECT 1 FROM customers WHERE customer_key = ? LIMIT 1',
      [candidate, candidate]
    );
    if (dup.length === 0) return candidate;
  }
  return `${base.slice(0, 112)}-${Date.now().toString(36)}`;
}

async function getHeldVouchers(conn, customerKey) {
  const [rows] = await conn.query(
    `SELECT COALESCE(SUM(request_waffle), 0) AS held_waffles,
            COALESCE(SUM(request_drink), 0) AS held_drinks
     FROM preorders
     WHERE customer_key = ? AND status IN ('pending', 'preparing', 'ready')`,
    [customerKey]
  );
  return {
    waffles: Number((rows[0] && rows[0].held_waffles) || 0),
    drinks: Number((rows[0] && rows[0].held_drinks) || 0)
  };
}

async function getReservedChairsSet(conn) {
  const [rows] = await conn.query(
    "SELECT reserved_chairs FROM preorders WHERE order_type = 'dinein' AND status IN ('pending', 'preparing', 'ready') AND reserved_chairs != '' AND DATE(created_at) = CURDATE()"
  );
  const taken = new Set();
  for (const r of rows) {
    for (const c of String(r.reserved_chairs || '').split(',')) {
      const clean = c.trim();
      if (clean) taken.add(clean);
    }
  }
  return taken;
}

module.exports = {
  pool,
  initDatabase,
  ensureColumn,
  ensureCustomer,
  allocateUniqueCustomerKey,
  getHeldVouchers,
  getReservedChairsSet
};
