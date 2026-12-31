import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import * as schema from './schema'

const DATA_DIR = join(process.cwd(), '.data')
const DB_PATH  = join(DATA_DIR, 'daylik.db')

mkdirSync(DATA_DIR, { recursive: true })

const sqlite = new Database(DB_PATH)
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('foreign_keys = ON')

export const db = drizzle(sqlite, { schema })

// ─── Bootstrap tables (idempotent) ────────────────────────────────────────────

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    display_name  TEXT,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );


  CREATE TABLE IF NOT EXISTS projects (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    name         TEXT NOT NULL,
    description  TEXT,
    color        TEXT NOT NULL DEFAULT '#64748B',
    icon         TEXT NOT NULL DEFAULT '📂',
    status       TEXT NOT NULL DEFAULT 'active',
    type         TEXT NOT NULL DEFAULT 'project',
    retainer_rate REAL,
    billing_cycle TEXT,
    client       TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    project_id  TEXT NOT NULL DEFAULT 'inbox',
    title       TEXT NOT NULL,
    description TEXT,
    status      TEXT NOT NULL DEFAULT 'todo',
    priority    TEXT NOT NULL DEFAULT 'medium',
    due_date    TEXT,
    due_time    TEXT,
    labels      TEXT NOT NULL DEFAULT '[]',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS routines (
    id             TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    title          TEXT NOT NULL,
    category       TEXT NOT NULL DEFAULT 'General',
    repeat_days    TEXT NOT NULL DEFAULT '[]',
    preferred_time TEXT,
    priority       TEXT NOT NULL DEFAULT 'medium',
    active         INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS routine_completions (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    routine_id TEXT NOT NULL,
    date       TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS routine_streaks (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    routine_id TEXT NOT NULL,
    current    INTEGER NOT NULL DEFAULT 0,
    longest    INTEGER NOT NULL DEFAULT 0,
    last_date  TEXT,
    UNIQUE(user_id, routine_id)
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id                TEXT PRIMARY KEY,
    user_id           TEXT NOT NULL,
    name              TEXT NOT NULL,
    relationship      TEXT NOT NULL DEFAULT 'friend',
    company           TEXT,
    role              TEXT,
    email             TEXT,
    phone             TEXT,
    birthday          TEXT,
    last_contact_date TEXT,
    tags              TEXT NOT NULL DEFAULT '[]',
    color             TEXT NOT NULL DEFAULT '#64748B',
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS contact_notes (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS library_items (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    type       TEXT NOT NULL DEFAULT 'note',
    title      TEXT,
    content    TEXT NOT NULL,
    source     TEXT,
    tags       TEXT NOT NULL DEFAULT '[]',
    favorite   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id                        TEXT PRIMARY KEY,
    user_id                   TEXT NOT NULL,
    endpoint                  TEXT NOT NULL UNIQUE,
    p256dh                    TEXT NOT NULL,
    auth                      TEXT NOT NULL,
    task_notify_mins_before   INTEGER,
    created_at                TEXT NOT NULL
  );
`)

// ─── Project shares table (added in v2) ──────────────────────────────────────
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS project_shares (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL,
    owner_user_id       TEXT NOT NULL,
    shared_with_user_id TEXT,
    permission          TEXT NOT NULL DEFAULT 'view',
    token               TEXT NOT NULL UNIQUE,
    status              TEXT NOT NULL DEFAULT 'pending',
    created_at          TEXT NOT NULL
  );
`)

// ─── Passkey tables (added in v3) ────────────────────────────────────────────
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS webauthn_credentials (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    public_key   TEXT NOT NULL,
    counter      INTEGER NOT NULL DEFAULT 0,
    backed_up    INTEGER NOT NULL DEFAULT 0,
    transports   TEXT NOT NULL DEFAULT '[]',
    aaguid       TEXT,
    name         TEXT NOT NULL DEFAULT 'Passkey',
    created_at   TEXT NOT NULL,
    last_used_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user
    ON webauthn_credentials(user_id);

  CREATE TABLE IF NOT EXISTS webauthn_challenges (
    attempt_id TEXT PRIMARY KEY,
    challenge  TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`)

// ─── Idempotent migrations (ADD COLUMN IF NOT EXISTS) ─────────────────────────
const existingCols = (table: string) =>
  (sqlite.pragma(`table_info(${table})`) as Array<{ name: string }>).map(r => r.name)

if (!existingCols('routines').includes('notify_at')) {
  sqlite.exec(`ALTER TABLE routines ADD COLUMN notify_at TEXT`)
}
if (!existingCols('tasks').includes('notify_times')) {
  sqlite.exec(`ALTER TABLE tasks ADD COLUMN notify_times TEXT`)
}
if (!existingCols('routines').includes('notify_times')) {
  sqlite.exec(`ALTER TABLE routines ADD COLUMN notify_times TEXT`)
}
if (!existingCols('tasks').includes('recurrence')) {
  sqlite.exec(`ALTER TABLE tasks ADD COLUMN recurrence TEXT`)
}
if (!existingCols('tasks').includes('idempotency_key')) {
  sqlite.exec(`ALTER TABLE tasks ADD COLUMN idempotency_key TEXT`)
}
if (!existingCols('tasks').includes('write_seq')) {
  sqlite.exec(`ALTER TABLE tasks ADD COLUMN write_seq INTEGER`)
}
// One task per account and client key; existing rows keep NULL and never collide.
sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS tasks_user_idempotency_key ON tasks (user_id, idempotency_key)`)
if (!existingCols('users').includes('signup_source')) {
  sqlite.exec(`ALTER TABLE users ADD COLUMN signup_source TEXT`)
}
if (!existingCols('push_subscriptions').includes('tz')) {
  sqlite.exec(`ALTER TABLE push_subscriptions ADD COLUMN tz TEXT`)
}

// ─── Finance tables (added in v4) ────────────────────────────────────────────
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS finance_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    slug TEXT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'cash',
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_accounts_user ON finance_accounts(user_id);

  CREATE TABLE IF NOT EXISTS finance_categories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    slug TEXT,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '💸',
    color TEXT NOT NULL DEFAULT '#64748B',
    kind TEXT NOT NULL DEFAULT 'expense',
    monthly_limit_minor INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_categories_user ON finance_categories(user_id);

  CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'expense',
    amount_minor INTEGER NOT NULL,
    account_id TEXT,
    to_account_id TEXT,
    category_id TEXT,
    project_id TEXT,
    date TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- Every read is "this user's rows for a month range", so index the pair.
  CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, date);
`)

// ─── Daylik+ tables (added in v5) ────────────────────────────────────────────
if (!existingCols('users').includes('trial_started_at')) {
  sqlite.exec(`ALTER TABLE users ADD COLUMN trial_started_at INTEGER`)
}

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS ai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ai_usage_user_created ON ai_usage(user_id, created_at);

  CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    status TEXT NOT NULL,
    currency TEXT,
    period_ends_at INTEGER NOT NULL,
    last_event_at INTEGER,
    cancelled_at INTEGER,
    ended_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    provider_payment_id TEXT UNIQUE,
    user_id TEXT,
    provider_subscription_id TEXT,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    currency TEXT,
    amount_minor INTEGER,
    buyer_email TEXT,
    expires_at INTEGER,
    period_ends_at INTEGER,
    last_event_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
  CREATE INDEX IF NOT EXISTS idx_payments_subscription ON payments(provider_subscription_id);
  -- At most one open checkout per user: two quick clicks cannot both create an invoice.
  CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_user_pending_checkout
    ON payments(user_id) WHERE kind = 'checkout' AND status = 'pending';

  CREATE TABLE IF NOT EXISTS billing_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    provider_payment_id TEXT,
    provider_subscription_id TEXT,
    occurred_at INTEGER,
    received_at INTEGER NOT NULL,
    processed_at INTEGER,
    error TEXT,
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL,
    is_safety INTEGER NOT NULL DEFAULT 0,
    format_version INTEGER NOT NULL,
    size_bytes INTEGER,
    sha256 TEXT,
    counts TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_backups_user_created ON backups(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_backups_expires ON backups(expires_at);
`)
// Payments recorded before this column have no period; refunds then leave the subscription's own period in place.
if (!existingCols('payments').includes('period_ends_at')) {
  sqlite.exec(`ALTER TABLE payments ADD COLUMN period_ends_at INTEGER`)
}

// ─── Undo deletions ───────────────────────────────────────────────────────────
// A recent deletion is held as a JSON snapshot of whole rows (including rowid)
// for 60 s, so the interface can offer a 10 s undo with a safety margin for
// hover/blur pauses and slow networks. Restored rows keep their old ids.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS deletion_undo (
    id           TEXT PRIMARY KEY,      -- undoId handed to the client
    user_id      TEXT NOT NULL,         -- who deleted it; only they can restore
    kind         TEXT NOT NULL,         -- task | project | routine | contact | contact_note | library | transaction | category | account | share
    target_id    TEXT NOT NULL,
    payload      TEXT,                  -- JSON [{ table, rows }]; NULL once restored
    created_at   INTEGER NOT NULL,      -- epoch ms
    expires_at   INTEGER NOT NULL,      -- created_at + 60 s (epoch ms)
    restored_at  INTEGER,               -- epoch ms when the undo was used
    push_sent_at INTEGER                -- epoch ms; project deletion push was sent to members exactly once
  );
  CREATE INDEX IF NOT EXISTS idx_deletion_undo_expires ON deletion_undo(expires_at);
`)
