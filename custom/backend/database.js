'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.resolve(
  process.env.PENDING_UI_DATA_DIR || path.join(__dirname, '..', 'database')
);
const DB_PATH = path.join(DATA_DIR, 'panel.db');

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    setting_key TEXT UNIQUE NOT NULL,
    setting_value TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inbounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag TEXT UNIQUE NOT NULL,
    protocol TEXT NOT NULL,
    listen TEXT DEFAULT '0.0.0.0',
    port INTEGER UNIQUE NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    settings_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    telegram_id TEXT,
    telegram_username TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ACTIVE'
      CHECK(status IN ('ACTIVE','INACTIVE')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    protocol TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    traffic_limit INTEGER DEFAULT 0,
    ip_limit INTEGER DEFAULT 0,
    expiry_date TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    inbound_id INTEGER REFERENCES inbounds(id),
    client_uuid TEXT,
    email TEXT,
    client_secret TEXT,
    customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS client_usage (
    client_id INTEGER PRIMARY KEY,
    upload_bytes INTEGER NOT NULL DEFAULT 0,
    download_bytes INTEGER NOT NULL DEFAULT 0,
    last_upload_counter INTEGER NOT NULL DEFAULT 0,
    last_download_counter INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS packages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    duration_days INTEGER NOT NULL,
    traffic_limit_gb REAL NOT NULL DEFAULT 0,
    protocol TEXT NOT NULL DEFAULT 'BOTH',
    enabled INTEGER NOT NULL DEFAULT 1,
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    currency TEXT NOT NULL DEFAULT 'MMK'
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT NOT NULL UNIQUE,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
    package_name TEXT NOT NULL,
    price REAL NOT NULL,
    duration_days INTEGER NOT NULL,
    traffic_limit_gb REAL NOT NULL,
    package_protocol TEXT NOT NULL,
    selected_protocol TEXT,
    client_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING'
      CHECK(status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
    client_id INTEGER UNIQUE REFERENCES clients(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_at TEXT,
    rejected_at TEXT,
    rejection_reason TEXT,
    renewal_client_id INTEGER REFERENCES clients(id),
    currency TEXT NOT NULL DEFAULT 'MMK',
    CHECK(price >= 0),
    CHECK(duration_days > 0),
    CHECK(traffic_limit_gb >= 0),
    CHECK(package_protocol IN ('VLESS','SHADOWSOCKS','BOTH')),
    CHECK(selected_protocol IS NULL OR selected_protocol IN ('VLESS','SHADOWSOCKS'))
  );

  CREATE TABLE IF NOT EXISTS order_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    telegram_file_id TEXT,
    telegram_file_unique_id TEXT,
    storage_path TEXT,
    mime_type TEXT,
    file_size INTEGER,
    caption TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING'
      CHECK(status IN ('PENDING','APPROVED','REJECTED')),
    reviewed_by_telegram_id TEXT,
    reviewed_at TEXT,
    rejection_reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor_telegram_id TEXT,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS telegram_notification_events (
    event_key TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(event_key, chat_id)
  );

  CREATE TABLE IF NOT EXISTS telegram_bot_state (
    state_key TEXT PRIMARY KEY,
    state_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS telegram_customer_sessions (
    telegram_user_id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS telegram_customer_notification_events (
    event_key TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(event_key, chat_id)
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_telegram_id
    ON customers(telegram_id)
    WHERE telegram_id IS NOT NULL AND telegram_id != '';

  CREATE INDEX IF NOT EXISTS idx_clients_customer_id
    ON clients(customer_id);

  CREATE INDEX IF NOT EXISTS idx_clients_enabled
    ON clients(enabled);

  CREATE INDEX IF NOT EXISTS idx_orders_customer
    ON orders(customer_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_orders_status
    ON orders(status, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_order_payments_order
    ON order_payments(order_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_order_events_order
    ON order_events(order_id, created_at);
`);

module.exports = { db, DB_PATH };

// Auto-migration: ensure ip_limit column exists on existing SQLite DBs
try {
  const cols = db.prepare("PRAGMA table_info(clients)").all();
  if (!cols.some(c => c.name === 'ip_limit')) {
    db.prepare("ALTER TABLE clients ADD COLUMN ip_limit INTEGER DEFAULT 0").run();
  }
} catch (_) {}
