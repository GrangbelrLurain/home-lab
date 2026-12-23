-- Shared document schema (legacy shared-doc tables). Column names are kept for compatibility.
CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, target TEXT NOT NULL, author_email TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS idx_comments_doc ON comments (doc, deleted_at, created_at);
CREATE TABLE IF NOT EXISTS checks (doc TEXT NOT NULL, item TEXT NOT NULL, checked INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (doc, item));
CREATE TABLE IF NOT EXISTS votes (doc TEXT NOT NULL, target TEXT NOT NULL, email TEXT NOT NULL, value INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (doc, target, email));
CREATE TABLE IF NOT EXISTS docs_meta (doc TEXT PRIMARY KEY, title TEXT NOT NULL, latest_rev INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, archived_at TEXT, touched_json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS doc_revisions (doc TEXT NOT NULL, rev INTEGER NOT NULL, content_json TEXT NOT NULL, author_email TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('web','sync','seed','revert')), message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, touched TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (doc, rev)) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS trg_doc_revisions_ai AFTER INSERT ON doc_revisions BEGIN UPDATE docs_meta SET latest_rev=NEW.rev, updated_at=NEW.created_at, updated_by=NEW.author_email, touched_json=json_patch(touched_json, NEW.touched) WHERE doc=NEW.doc; END;
CREATE INDEX IF NOT EXISTS idx_docs_meta_active ON docs_meta (archived_at, doc, latest_rev);
