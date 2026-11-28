PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS contracts (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  vendor        TEXT NOT NULL,
  source_path   TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_facts (
  id          TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  field       TEXT NOT NULL,
  value_json  TEXT,
  page        INTEGER,
  quote       TEXT NOT NULL DEFAULT '',
  confidence  REAL NOT NULL,
  extractor   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_facts_contract_field ON contract_facts(contract_id, field);

CREATE TABLE IF NOT EXISTS deadlines (
  id             TEXT PRIMARY KEY,
  contract_id    TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  renewal_date   TEXT NOT NULL,
  notice_due_date TEXT NOT NULL,
  status         TEXT NOT NULL,
  days_until_due INTEGER NOT NULL,
  computed_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  contract_id TEXT REFERENCES contracts(id) ON DELETE SET NULL,
  trigger     TEXT NOT NULL,
  lane        TEXT NOT NULL DEFAULT 'live',
  status      TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  ended_at    TEXT,
  halt_reason TEXT
);

CREATE TABLE IF NOT EXISTS steps (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS actions (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  contract_id     TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  tool            TEXT NOT NULL,
  args_json       TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL,
  external_ref    TEXT,
  executed_at     TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
  id          TEXT PRIMARY KEY,
  action_id   TEXT NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_at  TEXT,
  decided_by  TEXT,
  reason      TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id           TEXT NOT NULL,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq          INTEGER NOT NULL,
  ts           TEXT NOT NULL,
  actor        TEXT NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash    TEXT NOT NULL,
  hash         TEXT NOT NULL,
  PRIMARY KEY (run_id, id),
  UNIQUE(run_id, seq)
);

CREATE TABLE IF NOT EXISTS flags (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendors (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  allowlisted_domains_json TEXT NOT NULL DEFAULT '[]',
  verified_emails_json  TEXT NOT NULL DEFAULT '[]',
  created_at            TEXT NOT NULL
);
