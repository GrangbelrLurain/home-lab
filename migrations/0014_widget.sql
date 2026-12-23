CREATE TABLE IF NOT EXISTS widget_tokens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('READ', 'PUSH')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  PRIMARY KEY (user_id, scope)
);

CREATE TABLE IF NOT EXISTS agent_status (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  reported_at TEXT NOT NULL
);
