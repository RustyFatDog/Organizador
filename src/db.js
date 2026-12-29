import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'nicole.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- ---------- ajustes y acceso ----------
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at  TEXT NOT NULL,
    user_agent  TEXT NOT NULL DEFAULT ''
  );

  -- ---------- tareas ----------
  CREATE TABLE IF NOT EXISTS categories (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    name   TEXT    NOT NULL,
    color  TEXT    NOT NULL DEFAULT '#6b7280',
    sort   INTEGER NOT NULL DEFAULT 0
  );

  -- due_date: YYYY-MM-DD (fecha de la tarea o primer día de la serie)
  -- due_time: HH:MM o NULL (todo el día)
  -- recurrence: JSON {freq, interval, byweekday, until} o NULL
  -- remind_min: minutos de antelación del aviso o NULL (sin aviso)
  CREATE TABLE IF NOT EXISTS tasks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT    NOT NULL,
    notes         TEXT    NOT NULL DEFAULT '',
    category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    priority      INTEGER NOT NULL DEFAULT 2,
    status        TEXT    NOT NULL DEFAULT 'todo',
    due_date      TEXT,
    due_time      TEXT,
    duration_min  INTEGER NOT NULL DEFAULT 60,
    recurrence    TEXT,
    remind_min    INTEGER,
    sync_calendar INTEGER NOT NULL DEFAULT 1,
    sort          INTEGER NOT NULL DEFAULT 0,
    completed_at  TEXT,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);

  CREATE TABLE IF NOT EXISTS subtasks (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title    TEXT    NOT NULL,
    done     INTEGER NOT NULL DEFAULT 0,
    sort     INTEGER NOT NULL DEFAULT 0
  );

  -- Repeticiones completadas de una tarea recurrente (una fila por día hecho).
  CREATE TABLE IF NOT EXISTS task_done (
    task_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    date     TEXT    NOT NULL,
    done_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (task_id, date)
  );

  -- Repeticiones saltadas o borradas de una serie.
  CREATE TABLE IF NOT EXISTS task_skip (
    task_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    date     TEXT    NOT NULL,
    PRIMARY KEY (task_id, date)
  );

  -- ---------- calendarios externos ----------
  CREATE TABLE IF NOT EXISTS cal_accounts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    provider    TEXT NOT NULL,             -- google | icloud
    name        TEXT NOT NULL,
    credentials TEXT NOT NULL,             -- JSON
    last_sync   TEXT,
    last_error  TEXT
  );

  CREATE TABLE IF NOT EXISTS calendars (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id  INTEGER NOT NULL REFERENCES cal_accounts(id) ON DELETE CASCADE,
    remote_id   TEXT    NOT NULL,          -- id de Google o URL CalDAV
    name        TEXT    NOT NULL,
    color       TEXT    NOT NULL DEFAULT '#4f7cac',
    visible     INTEGER NOT NULL DEFAULT 1,
    read_only   INTEGER NOT NULL DEFAULT 0,
    UNIQUE (account_id, remote_id)
  );

  CREATE TABLE IF NOT EXISTS cal_events (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    calendar_id  INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    remote_id    TEXT    NOT NULL,         -- id de la instancia (Google) o UID+RECURRENCE-ID (iCloud)
    series_id    TEXT,                     -- evento padre si es una repetición
    href         TEXT,                     -- recurso CalDAV
    etag         TEXT,
    title        TEXT    NOT NULL DEFAULT '',
    location     TEXT    NOT NULL DEFAULT '',
    description  TEXT    NOT NULL DEFAULT '',
    start        TEXT    NOT NULL,         -- ISO UTC o YYYY-MM-DD si all_day
    end          TEXT    NOT NULL,
    all_day      INTEGER NOT NULL DEFAULT 0,
    recurring    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (calendar_id, remote_id)
  );
  CREATE INDEX IF NOT EXISTS idx_cal_events_start ON cal_events(start);

  -- Evento externo que representa a una tarea (para no duplicarla y mantenerla al día).
  CREATE TABLE IF NOT EXISTS task_links (
    task_id      INTEGER PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    calendar_id  INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    remote_id    TEXT    NOT NULL,         -- id de Google o UID iCloud
    href         TEXT,
    etag         TEXT,
    pushed_hash  TEXT                      -- huella de lo último enviado
  );

  -- ---------- ahorro (importes en céntimos) ----------
  CREATE TABLE IF NOT EXISTS accounts (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    name             TEXT    NOT NULL,
    type             TEXT    NOT NULL DEFAULT 'corriente',  -- corriente | ahorro | efectivo | otra
    initial_balance  INTEGER NOT NULL DEFAULT 0,
    color            TEXT    NOT NULL DEFAULT '#2f7d6d',
    archived         INTEGER NOT NULL DEFAULT 0,
    sort             INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS fin_categories (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT    NOT NULL,
    kind    TEXT    NOT NULL,              -- expense | income
    color   TEXT    NOT NULL DEFAULT '#6b7280',
    budget  INTEGER,                       -- límite mensual (solo gastos)
    sort    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS recurring (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    kind          TEXT    NOT NULL,        -- expense | income
    amount        INTEGER NOT NULL,
    account_id    INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    category_id   INTEGER REFERENCES fin_categories(id) ON DELETE SET NULL,
    day           INTEGER NOT NULL,        -- día del mes (1-31; si el mes es más corto, el último)
    start_month   TEXT    NOT NULL,        -- YYYY-MM
    end_month     TEXT,
    remind        INTEGER NOT NULL DEFAULT 1,
    active        INTEGER NOT NULL DEFAULT 1
  );

  -- Meses en los que ya se apuntó un gasto fijo (aunque luego se borre el movimiento).
  CREATE TABLE IF NOT EXISTS recurring_runs (
    recurring_id  INTEGER NOT NULL REFERENCES recurring(id) ON DELETE CASCADE,
    month         TEXT    NOT NULL,
    PRIMARY KEY (recurring_id, month)
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    date           TEXT    NOT NULL,       -- YYYY-MM-DD
    kind           TEXT    NOT NULL,       -- expense | income | transfer
    amount         INTEGER NOT NULL,       -- siempre positivo
    account_id     INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    to_account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    category_id    INTEGER REFERENCES fin_categories(id) ON DELETE SET NULL,
    note           TEXT    NOT NULL DEFAULT '',
    recurring_id   INTEGER REFERENCES recurring(id) ON DELETE SET NULL,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);

  CREATE TABLE IF NOT EXISTS goals (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    target      INTEGER NOT NULL,
    saved       INTEGER NOT NULL DEFAULT 0, -- aportado a mano (si no va unido a una cuenta)
    account_id  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    deadline    TEXT,
    color       TEXT    NOT NULL DEFAULT '#c27c2c',
    done        INTEGER NOT NULL DEFAULT 0
  );

  -- ---------- hábitos ----------
  CREATE TABLE IF NOT EXISTS habits (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT    NOT NULL,
    category_id  INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    per_week     INTEGER NOT NULL,         -- meta: días por semana (1-7)
    created      TEXT    NOT NULL,         -- YYYY-MM-DD
    until        TEXT                      -- último domingo en que cuenta, o NULL si es de todas las semanas
  );

  CREATE TABLE IF NOT EXISTS habit_done (
    habit_id  INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    date      TEXT    NOT NULL,
    PRIMARY KEY (habit_id, date)
  );

  CREATE TABLE IF NOT EXISTS energy (
    date   TEXT PRIMARY KEY,
    level  INTEGER NOT NULL                -- 1-5
  );

  -- ---------- avisos ----------
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint    TEXT PRIMARY KEY,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Avisos ya enviados (para no repetirlos).
  CREATE TABLE IF NOT EXISTS sent_alerts (
    key      TEXT PRIMARY KEY,
    sent_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Bases de datos creadas antes de que los hábitos pudieran ser de una sola semana.
if (!db.prepare("SELECT 1 FROM pragma_table_info('habits') WHERE name = 'until'").get()) db.exec('ALTER TABLE habits ADD COLUMN until TEXT');

// Datos iniciales la primera vez.
if (!db.prepare('SELECT 1 FROM categories LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO categories (name, color, sort) VALUES (?, ?, ?)');
  [
    ['Trabajo', '#3b6fb6'],
    ['Deporte', '#2f9e6b'],
    ['Ocio', '#d4762c'],
  ].forEach(([n, c], i) => ins.run(n, c, i));
}

if (!db.prepare('SELECT 1 FROM fin_categories LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO fin_categories (name, kind, color, sort) VALUES (?, ?, ?, ?)');
  [
    ['Comida', 'expense', '#d4762c'],
    ['Casa', 'expense', '#3b6fb6'],
    ['Transporte', 'expense', '#7a5cc4'],
    ['Ocio', 'expense', '#d4487a'],
    ['Suscripciones', 'expense', '#2b9bb0'],
    ['Salud y deporte', 'expense', '#2f9e6b'],
    ['Ropa', 'expense', '#a86a3d'],
    ['Otros gastos', 'expense', '#7b8580'],
    ['Nómina', 'income', '#2f9e6b'],
    ['Otros ingresos', 'income', '#3b6fb6'],
  ].forEach(([n, k, c], i) => ins.run(n, k, c, i));
}

if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO accounts (name, type, color, sort) VALUES (?, ?, ?, ?)');
  ins.run('Cuenta corriente', 'corriente', '#3b6fb6', 0);
  ins.run('Ahorro', 'ahorro', '#2f9e6b', 1);
  ins.run('Efectivo', 'efectivo', '#c27c2c', 2);
}

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, JSON.stringify(value));
}

/** Ejecuta fn dentro de una transacción. */
export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
