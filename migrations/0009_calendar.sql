CREATE TABLE IF NOT EXISTS family_events (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('EVENT', 'BIRTHDAY', 'ANNIVERSARY')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  note TEXT,
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  start_time TEXT CHECK (start_time IS NULL OR start_time GLOB '[0-9][0-9]:[0-9][0-9]'),
  end_time TEXT CHECK (end_time IS NULL OR end_time GLOB '[0-9][0-9]:[0-9][0-9]'),
  is_all_day INTEGER NOT NULL DEFAULT 1 CHECK (is_all_day IN (0, 1)),
  repeat TEXT NOT NULL DEFAULT 'NONE' CHECK (repeat IN ('NONE', 'YEARLY')),
  person_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_family_events_family_start ON family_events(family_id, start_date);
CREATE INDEX IF NOT EXISTS idx_family_events_family_kind ON family_events(family_id, kind);
