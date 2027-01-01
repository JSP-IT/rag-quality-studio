// Schema changes, applied in order on start and recorded in schema_migrations. Never edit a released migration; add a
// new one.

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE installation (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE datasets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL,
  source_id_pattern TEXT NOT NULL,
  judge_authorised INTEGER NOT NULL DEFAULT 0,
  judge_authorised_at TEXT,
  demo INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  kind TEXT NOT NULL,
  expected_sources TEXT NOT NULL,
  reference_answer TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX questions_dataset ON questions (dataset_id, position, id);
CREATE UNIQUE INDEX questions_ref ON questions (dataset_id, ref) WHERE ref <> '';

CREATE TABLE endpoints (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  adapter TEXT NOT NULL,
  settings TEXT NOT NULL,
  secret TEXT,
  demo INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE judges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  model TEXT NOT NULL,
  timeout_ms INTEGER NOT NULL,
  secret TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  dataset_name TEXT NOT NULL,
  endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
  endpoint_snapshot TEXT NOT NULL,
  judge_id TEXT REFERENCES judges(id) ON DELETE SET NULL,
  judge_name TEXT,
  judge_model TEXT,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  k_values TEXT NOT NULL,
  concurrency INTEGER NOT NULL,
  summary TEXT,
  error TEXT,
  demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX runs_created ON runs (created_at, id);
CREATE INDEX runs_dataset ON runs (dataset_id, created_at);

CREATE TABLE run_results (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  ref TEXT NOT NULL,
  question_text TEXT NOT NULL,
  kind TEXT NOT NULL,
  expected_sources TEXT NOT NULL,
  reference_answer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  latency_ms INTEGER,
  retrieved TEXT NOT NULL DEFAULT '[]',
  answer TEXT,
  cited_ids TEXT NOT NULL DEFAULT '[]',
  warnings TEXT NOT NULL DEFAULT '[]',
  retrieval TEXT,
  citations TEXT,
  abstention TEXT,
  judge TEXT
);
CREATE INDEX run_results_run ON run_results (run_id, position, id);
`,
  },
  {
    version: 2,
    name: 'people, sessions and the audit log',
    sql: `
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'auditor', 'operator', 'admin')),
  closed INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX people_email ON people (lower(email));

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT REFERENCES people(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_person ON sessions (person_id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_id TEXT,
  target_name TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_at ON audit_log (at);
CREATE TRIGGER audit_log_unchanged BEFORE UPDATE ON audit_log BEGIN
  SELECT RAISE(ABORT, 'The audit log cannot be changed');
END;

ALTER TABLE datasets ADD COLUMN created_by TEXT;
ALTER TABLE runs ADD COLUMN created_by TEXT;
`,
  },
  {
    version: 3,
    name: 'single sign-on',
    sql: `
ALTER TABLE people ADD COLUMN oidc_subject TEXT;
CREATE UNIQUE INDEX people_oidc_subject ON people (oidc_subject);
ALTER TABLE sessions ADD COLUMN id_token TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN sid TEXT NOT NULL DEFAULT '';
CREATE INDEX sessions_sid ON sessions (sid);
`,
  },
  {
    version: 4,
    name: 'tokens of programs and repeated requests',
    sql: `
CREATE TABLE program_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'auditor', 'operator')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE idempotency_keys (
  maker TEXT NOT NULL,
  key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  PRIMARY KEY (maker, key)
);
CREATE INDEX idempotency_keys_run ON idempotency_keys (run_id);
`,
  },
  {
    version: 5,
    name: 'acceptance criteria, approved baselines and verdicts',
    sql: `
ALTER TABLE questions ADD COLUMN critical INTEGER NOT NULL DEFAULT 0;
ALTER TABLE run_results ADD COLUMN critical INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN dataset_version INTEGER;
ALTER TABLE runs ADD COLUMN dataset_updated_at TEXT;
ALTER TABLE runs ADD COLUMN endpoint_version INTEGER;
ALTER TABLE runs ADD COLUMN verdict TEXT;
ALTER TABLE runs ADD COLUMN acceptance TEXT;

CREATE TABLE criteria (
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  criteria TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (dataset_id, endpoint_id)
);
CREATE INDEX criteria_endpoint ON criteria (endpoint_id);

CREATE TABLE baselines (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  run_label TEXT NOT NULL,
  run_created_at TEXT NOT NULL,
  comment TEXT NOT NULL,
  approved_by TEXT,
  approved_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT,
  ended_by_name TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX baselines_current ON baselines (dataset_id, endpoint_id) WHERE ended_at IS NULL;
CREATE INDEX baselines_endpoint ON baselines (endpoint_id);
CREATE INDEX baselines_run ON baselines (run_id);
`,
  },
];
