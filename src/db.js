// One SQLite file via node:sqlite. Small data, synchronous calls; every row is plain JSON-able.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, tagline TEXT NOT NULL DEFAULT '', personality TEXT NOT NULL,
  model TEXT NOT NULL, num_ctx INTEGER NOT NULL, tools TEXT NOT NULL DEFAULT '[]', avatar_seed TEXT NOT NULL,
  temperature REAL, created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, agent_id TEXT, parent_id TEXT, label TEXT, model TEXT NOT NULL,
  num_ctx INTEGER NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, error_code TEXT, error_message TEXT,
  output TEXT NOT NULL DEFAULT '', tokens_in INTEGER, tokens_out INTEGER, tok_per_s REAL, ctx_used INTEGER,
  load_ms INTEGER, spill_mib INTEGER, created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at);
CREATE INDEX IF NOT EXISTS idx_runs_parent ON runs(parent_id);
CREATE TABLE IF NOT EXISTS run_events (
  run_id TEXT NOT NULL, seq INTEGER NOT NULL, t_ms INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);
CREATE TABLE IF NOT EXISTS arena_matches (
  id TEXT PRIMARY KEY, task TEXT NOT NULL, a_agent_id TEXT, b_agent_id TEXT, a_run_id TEXT, b_run_id TEXT,
  status TEXT NOT NULL, winner TEXT, created_at TEXT NOT NULL, voted_at TEXT
);
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, config TEXT NOT NULL, status TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, result TEXT, error_message TEXT,
  created_at TEXT NOT NULL, ended_at TEXT
);
CREATE TABLE IF NOT EXISTS bench_results (
  id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, model TEXT NOT NULL, num_ctx INTEGER NOT NULL, vram_mib INTEGER,
  size_mib INTEGER, spill_mib INTEGER, load_ms INTEGER, prompt_tps REAL, gen_tps REAL, error_code TEXT,
  error_message TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bench_model ON bench_results(model, num_ctx);
CREATE TABLE IF NOT EXISTS file_versions (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, before TEXT, after TEXT, op TEXT NOT NULL, run_id TEXT,
  undone_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fv_path ON file_versions(path, created_at);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_memories_agent ON memories(agent_id);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

// A database made under the app's old name stays where it is and keeps being used.
function dbFile(dataDir) {
  const current = path.join(dataDir, 'spuddeck.db');
  const old = path.join(dataDir, 'local-ai.db');
  return !fs.existsSync(current) && fs.existsSync(old) ? old : current;
}

export function openDb(dataDir) {
  const memory = dataDir === ':memory:';
  if (!memory) fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(memory ? ':memory:' : dbFile(dataDir));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = ${config.dbBusyTimeoutMs};`);
  db.exec(SCHEMA);
  // Added later: existing databases get the columns, old rows stay NULL and are computed on read.
  const fvCols = db.prepare('PRAGMA table_info(file_versions)').all().map((c) => c.name);
  for (const c of ['added', 'removed']) if (!fvCols.includes(c)) db.exec(`ALTER TABLE file_versions ADD COLUMN ${c} INTEGER`);
  // thread_id is the first run of a conversation; a run that isn't a reply has none.
  if (!db.prepare('PRAGMA table_info(runs)').all().some((c) => c.name === 'thread_id')) db.exec('ALTER TABLE runs ADD COLUMN thread_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_runs_thread ON runs(thread_id)');
  const cache = new Map();
  const stmt = (sql) => cache.get(sql) ?? cache.set(sql, db.prepare(sql)).get(sql);
  const plain = (row) => (row ? { ...row } : row);
  return {
    raw: db,
    get: (sql, ...a) => plain(stmt(sql).get(...a)),
    all: (sql, ...a) => stmt(sql).all(...a).map(plain),
    run: (sql, ...a) => stmt(sql).run(...a),
    tx(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
