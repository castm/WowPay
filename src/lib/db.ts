import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type SqliteDatabase = DatabaseSync;

let singletonDatabase: DatabaseSync | null = null;

export function openDatabase(databasePath: string): DatabaseSync {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }
  const database = new DatabaseSync(databasePath);
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA busy_timeout = 5000');
  database.exec('PRAGMA foreign_keys = ON');
  return database;
}

export function getDatabase(): DatabaseSync {
  if (!singletonDatabase) {
    const databasePath = process.env.DATABASE_PATH || 'data/wopay.db';
    singletonDatabase = openDatabase(databasePath);
    migrateDatabase(singletonDatabase);
  }
  return singletonDatabase;
}

export function resetDatabaseSingleton(): void {
  singletonDatabase?.close();
  singletonDatabase = null;
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS alipay_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    bill_user_id TEXT,
    open_id TEXT,
    app_id TEXT NOT NULL,
    app_private_key_enc TEXT NOT NULL,
    alipay_public_key TEXT NOT NULL,
    qr_code_path TEXT,
    qr_code_content TEXT,
    match_mode TEXT NOT NULL DEFAULT 'memo_dynamic',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS apps (
    id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL UNIQUE,
    app_secret TEXT NOT NULL,
    name TEXT NOT NULL,
    callback_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL UNIQUE,
    app_id TEXT NOT NULL,
    out_trade_no TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    match_mode TEXT NOT NULL,
    memo_code TEXT,
    qr_content TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    alipay_account_id TEXT NOT NULL,
    qr_code_url TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    paid_at TEXT,
    matched_receipt_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (app_id, out_trade_no)
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_serial_pending_amount
    ON orders (alipay_account_id, amount_cents)
    WHERE status = 'pending' AND match_mode = 'serial';

  CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    alipay_account_id TEXT NOT NULL,
    account_log_id TEXT NOT NULL UNIQUE,
    alipay_order_no TEXT,
    merchant_order_no TEXT,
    direction TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    trans_dt TEXT NOT NULL,
    other_account TEXT,
    receipt_type TEXT,
    trans_memo TEXT,
    biz_desc TEXT,
    biz_nos TEXT,
    raw_json TEXT NOT NULL,
    matched_order_id TEXT,
    match_state TEXT NOT NULL DEFAULT 'unmatched',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    order_id TEXT NOT NULL,
    app_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    app_id TEXT NOT NULL,
    url TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    last_status_code INTEGER,
    last_response TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nonces (
    nonce TEXT PRIMARY KEY,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS operation_runtime_state (
    key TEXT PRIMARY KEY,
    last_error TEXT,
    last_success_at TEXT,
    last_attempt_at TEXT,
    updated_at TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE orders ADD COLUMN pay_deadline TEXT NOT NULL DEFAULT '';
  ALTER TABLE orders ADD COLUMN lock_expires_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE orders ADD COLUMN closed_at TEXT;

  UPDATE orders SET
    pay_deadline = strftime('%Y-%m-%dT%H:%M:%fZ', replace(created_at, 'Z', ''), '+90 seconds'),
    lock_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', replace(created_at, 'Z', ''), '+110 seconds'),
    closed_at = CASE WHEN status IN ('expired', 'canceled') THEN updated_at ELSE NULL END;

  DROP INDEX IF EXISTS idx_orders_serial_pending_amount;
  ALTER TABLE orders DROP COLUMN match_mode;
  ALTER TABLE orders DROP COLUMN memo_code;
  ALTER TABLE orders DROP COLUMN qr_content;
  ALTER TABLE orders DROP COLUMN expires_at;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_account_pending
    ON orders (alipay_account_id)
    WHERE status = 'pending';

  ALTER TABLE alipay_accounts ADD COLUMN business_app_id TEXT;
  ALTER TABLE alipay_accounts DROP COLUMN match_mode;
  CREATE INDEX IF NOT EXISTS idx_alipay_accounts_business_app
    ON alipay_accounts (business_app_id);

  ALTER TABLE operation_runtime_state ADD COLUMN last_covered_until TEXT;

  DELETE FROM settings WHERE key IN ('default_match_mode', 'match_memo_fields', 'order_expire_seconds');
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_receipts_created_at ON receipts (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_events_created_at ON events (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created_at ON webhook_deliveries (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_alipay_accounts_created_at ON alipay_accounts (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_apps_created_at ON apps (created_at DESC, id DESC);
  `,
  `
  ALTER TABLE orders ADD COLUMN archived_at TEXT;
  ALTER TABLE receipts ADD COLUMN archived_at TEXT;
  ALTER TABLE events ADD COLUMN archived_at TEXT;
  ALTER TABLE webhook_deliveries ADD COLUMN archived_at TEXT;
  CREATE INDEX IF NOT EXISTS idx_orders_archived_at ON orders (archived_at);
  CREATE INDEX IF NOT EXISTS idx_receipts_archived_at ON receipts (archived_at);
  CREATE INDEX IF NOT EXISTS idx_events_archived_at ON events (archived_at);
  CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_archived_at ON webhook_deliveries (archived_at);
  `
];

export function migrateDatabase(database: DatabaseSync): void {
  database.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)'
  );
  const appliedRows = database.prepare('SELECT version FROM schema_migrations').all() as Array<{
    version: number;
  }>;
  const appliedVersions = new Set(appliedRows.map((row) => row.version));
  for (let index = 0; index < MIGRATIONS.length; index += 1) {
    const version = index + 1;
    if (appliedVersions.has(version)) continue;
    database.exec(MIGRATIONS[index]);
    database
      .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(version, new Date().toISOString());
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
