CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kdf_salt TEXT NOT NULL,
  kdf_iter INTEGER NOT NULL CHECK (kdf_iter BETWEEN 600000 AND 2000000),
  wrapped_vk TEXT NOT NULL,
  wrap_iv TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (family_id, owner_user_id)
);

CREATE INDEX IF NOT EXISTS idx_vaults_family_owner ON vaults(family_id, owner_user_id);

CREATE TABLE IF NOT EXISTS vault_items (
  id TEXT NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  title_ct TEXT NOT NULL,
  title_iv TEXT NOT NULL,
  body_ct TEXT NOT NULL,
  body_iv TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (vault_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vault_items_vault_updated ON vault_items(vault_id, updated_at);
