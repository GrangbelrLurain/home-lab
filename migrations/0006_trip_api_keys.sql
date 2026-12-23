CREATE TABLE IF NOT EXISTS trip_api_keys (
  id TEXT PRIMARY KEY NOT NULL,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('READ', 'WRITE')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trip_api_keys_trip ON trip_api_keys(trip_id);
CREATE INDEX IF NOT EXISTS idx_trip_api_keys_created_by ON trip_api_keys(created_by);

CREATE TABLE IF NOT EXISTS trip_api_audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  api_key_id TEXT REFERENCES trip_api_keys(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  tool_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('READ', 'WRITE', 'DELETE')),
  entity_type TEXT,
  entity_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'DENIED', 'ERROR')),
  summary TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trip_api_audit_logs_trip_created ON trip_api_audit_logs(trip_id, created_at);

CREATE TABLE IF NOT EXISTS api_key_usage (
  api_key_id TEXT NOT NULL REFERENCES trip_api_keys(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (api_key_id, bucket)
);
