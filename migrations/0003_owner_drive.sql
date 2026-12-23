CREATE TABLE IF NOT EXISTS dev_drive_folders (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dev_drive_folder_parent_name ON dev_drive_folders(parent_id, name);
CREATE TABLE IF NOT EXISTS dev_drive_blobs (
  id TEXT PRIMARY KEY NOT NULL,
  bytes BLOB NOT NULL,
  trashed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS storage_oauth_states (
  state TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
