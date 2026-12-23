CREATE TABLE IF NOT EXISTS saved_places (
  id TEXT PRIMARY KEY NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE SET NULL,
  alias TEXT NOT NULL CHECK (length(alias) BETWEEN 1 AND 30),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  address TEXT,
  lat REAL,
  lng REAL,
  google_map_url TEXT,
  naver_map_url TEXT,
  icon TEXT NOT NULL DEFAULT 'pin' CHECK (icon IN ('home', 'parents', 'pin', 'star')),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK ((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180))
);

CREATE INDEX IF NOT EXISTS idx_saved_places_owner ON saved_places(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_saved_places_family ON saved_places(family_id) WHERE family_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_places_owner_alias ON saved_places(owner_user_id, alias COLLATE NOCASE);
