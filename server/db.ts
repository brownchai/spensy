import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type DB = Database.Database

export const dataDir = () => process.env.SPENSY_DATA_DIR ?? (process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Spensy')
  : join(homedir(), 'Library/Application Support/Spensy'))
export const dbPath = () => join(dataDir(), 'ledger.db')
export const now = () => new Date().toISOString()

const SCHEMA = `
CREATE TABLE people (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0)
) STRICT;
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people(id),
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('bank','card')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  legacy_name TEXT COLLATE NOCASE,
  UNIQUE (person_id, name),
  UNIQUE (id, person_id)
) STRICT;
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(label)) > 0),
  color TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL CHECK (date IS strftime('%Y-%m-%d', date)),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  kind TEXT NOT NULL CHECK (kind IN ('expense','refund','income','transfer','investment')),
  subkind TEXT CHECK (subkind IN ('salary','other_income','credit_card_repayment','investment','between_us')),
  category_id TEXT REFERENCES categories(id),
  payee TEXT NOT NULL CHECK (length(trim(payee)) > 0),
  description TEXT NOT NULL DEFAULT '',
  person_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  linked_transaction_id TEXT REFERENCES transactions(id),
  review_reason TEXT,
  source TEXT NOT NULL,
  edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (account_id, person_id) REFERENCES accounts(id, person_id),
  CHECK (category_id IS NULL OR kind IN ('expense','refund')),
  CHECK (subkind IS NULL OR kind NOT IN ('expense','refund'))
) STRICT;
CREATE INDEX transactions_date ON transactions(date) WHERE deleted_at IS NULL;
CREATE INDEX transactions_match ON transactions(person_id, amount_paise, date);
CREATE TABLE transaction_history (
  id INTEGER PRIMARY KEY,
  group_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT NOT NULL,
  at TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX history_transaction ON transaction_history(transaction_id);
CREATE INDEX history_group ON transaction_history(group_id);
CREATE TABLE legacy_records (
  legacy_id TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('transaction','holding')),
  raw_json TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  migrated_at TEXT NOT NULL,
  PRIMARY KEY (record_type, legacy_id)
) STRICT;
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged','committed','undone','discarded')),
  created_at TEXT NOT NULL,
  committed_at TEXT
) STRICT;
CREATE TABLE import_rows (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  suggested_from TEXT,
  transaction_id TEXT REFERENCES transactions(id)
) STRICT;
CREATE TABLE category_rules (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(pattern)) > 1),
  category_id TEXT NOT NULL REFERENCES categories(id)
) STRICT;
CREATE TABLE holdings (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL CHECK (length(trim(symbol)) > 0),
  type TEXT NOT NULL CHECK (type IN ('stock','mf')),
  person_id INTEGER NOT NULL REFERENCES people(id),
  qty REAL NOT NULL CHECK (qty >= 0),
  buy_avg REAL NOT NULL CHECK (buy_avg >= 0),
  ltp REAL NOT NULL CHECK (ltp >= 0),
  as_of TEXT NOT NULL CHECK (as_of IS strftime('%Y-%m-%d', as_of)),
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE TABLE holding_prices (
  holding_id TEXT NOT NULL REFERENCES holdings(id),
  as_of TEXT NOT NULL,
  qty REAL NOT NULL,
  buy_avg REAL NOT NULL,
  ltp REAL NOT NULL,
  PRIMARY KEY (holding_id, as_of)
) STRICT;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`

const MATCHES_AND_RECURRING = `
CREATE INDEX transactions_linked ON transactions(linked_transaction_id) WHERE linked_transaction_id IS NOT NULL;
CREATE TABLE match_dismissals (key TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT;
CREATE TABLE recurring (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  words TEXT NOT NULL CHECK (length(trim(words)) > 1),
  person_id INTEGER NOT NULL REFERENCES people(id),
  kind TEXT NOT NULL CHECK (kind IN ('expense','investment')),
  every TEXT NOT NULL CHECK (every IN ('month','quarter','year')),
  status TEXT NOT NULL CHECK (status IN ('active','stopped','ignored')),
  updated_at TEXT NOT NULL
) STRICT;
`

const COLLECTIONS = `
CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;
ALTER TABLE transactions ADD COLUMN collection_id INTEGER REFERENCES collections(id);
CREATE INDEX transactions_collection ON transactions(collection_id) WHERE collection_id IS NOT NULL;
`

const GOALS = `
CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  type TEXT NOT NULL CHECK (type IN ('limit','invest')),
  category_id TEXT REFERENCES categories(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  CHECK (type = 'limit' OR category_id IS NULL)
) STRICT;
CREATE UNIQUE INDEX goals_one_each ON goals(month, type, coalesce(category_id, ''));
`

/** Append new schema steps here; never edit one that has shipped. */
const STEPS = [SCHEMA, MATCHES_AND_RECURRING, COLLECTIONS, GOALS]

export function openDb(path = dbPath()): DB {
  if (path !== ':memory:') mkdirSync(dataDir(), { recursive: true, mode: 0o700 })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  const version = db.pragma('user_version', { simple: true }) as number
  if (version > STEPS.length) throw new Error('This database was created by a newer version of the app.')
  if (version > 0 && version < STEPS.length && path !== ':memory:') {
    // Keep a copy from before the update, in the usual backups folder.
    const dir = join(dirname(path), 'backups')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const copy = join(dir, `before-update-${now().replace(/[:.]/g, '-')}.db`)
    if (!existsSync(copy)) db.prepare('VACUUM INTO ?').run(copy)
  }
  for (let v = version; v < STEPS.length; v++) {
    // Another copy may have done this step since: the app and the import command can start together.
    db.transaction(() => {
      if ((db.pragma('user_version', { simple: true }) as number) > v) return
      db.exec(STEPS[v])
      db.pragma(`user_version = ${v + 1}`)
    }).immediate()
  }
  seedCategories(db)
  return db
}

/** Order is the validated chart order, so neighbouring colours stay distinguishable. */
const DEFAULT_CATEGORIES = [
  ['house', 'House'],
  ['dining_and_entertainment', 'Dining & Entertainment'],
  ['travel', 'Travel'],
  ['shopping', 'Shopping'],
  ['hobbies', 'Hobbies'],
  ['miscellaneous', 'Miscellaneous']
]
function seedCategories(db: DB) {
  if (db.prepare('SELECT 1 FROM categories').get()) return
  const add = db.prepare('INSERT OR IGNORE INTO categories (id, label, color, sort) VALUES (?, ?, ?, ?)')
  DEFAULT_CATEGORIES.forEach(([id, label], i) => add.run(id, label, `series-${i + 1}`, i))
}

export const getSetting = (db: DB, key: string): string | undefined =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
export const setSetting = (db: DB, key: string, value: string) =>
  db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

/** An error whose message is safe and useful to show to the user. */
export class UserError extends Error {
  status: 400 | 404 | 409
  constructor(message: string, status: 400 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}
