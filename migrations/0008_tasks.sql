CREATE TABLE IF NOT EXISTS family_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('SHOPPING', 'CHORE', 'NOTICE')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  note TEXT,
  assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  is_done INTEGER NOT NULL DEFAULT 0 CHECK (is_done IN (0, 1)),
  done_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  done_at TEXT,
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  sort_order TEXT NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE TABLE IF NOT EXISTS family_polls (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS family_poll_options (
  id TEXT PRIMARY KEY NOT NULL,
  poll_id TEXT NOT NULL REFERENCES family_polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  sort_order TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS family_poll_votes (
  poll_id TEXT NOT NULL REFERENCES family_polls(id) ON DELETE CASCADE,
  option_id TEXT NOT NULL REFERENCES family_poll_options(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (poll_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_family_tasks_family_kind_done ON family_tasks(family_id, kind, is_done);
CREATE INDEX IF NOT EXISTS idx_family_tasks_family_kind_order ON family_tasks(family_id, kind, sort_order);
CREATE INDEX IF NOT EXISTS idx_family_polls_family_created ON family_polls(family_id, created_at);
CREATE INDEX IF NOT EXISTS idx_family_poll_options_poll_order ON family_poll_options(poll_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_family_poll_votes_poll_option ON family_poll_votes(poll_id, option_id);
