CREATE TABLE IF NOT EXISTS parse_daily_usage (
  family_id TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (family_id, usage_date)
);

CREATE TABLE IF NOT EXISTS parse_cache (
  hash TEXT PRIMARY KEY NOT NULL,
  candidates_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_parse_cache_expires ON parse_cache(expires_at);
