-- One opaque identity per shopping-list lifetime. Quantity edits keep it.
ALTER TABLE shopping ADD COLUMN export_id TEXT;
ALTER TABLE shopping ADD COLUMN store TEXT COLLATE NOCASE;
UPDATE shopping SET export_id = lower(hex(randomblob(16)));
CREATE UNIQUE INDEX shopping_identity ON shopping(export_id);
-- Covers both normal additions and named-column imports of legacy rows.
CREATE TRIGGER shopping_identity_insert AFTER INSERT ON shopping
WHEN NEW.export_id IS NULL
BEGIN
  UPDATE shopping SET export_id = lower(hex(randomblob(16))) WHERE rowid = NEW.rowid;
END;

CREATE TABLE shopping_choices (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  household_id INTEGER NOT NULL,
  lang TEXT NOT NULL,
  options TEXT NOT NULL,
  poll_id TEXT UNIQUE,
  option_ids TEXT,
  expires_at REAL NOT NULL,
  UNIQUE (handle, chat_id)
);
CREATE INDEX shopping_choices_expiry ON shopping_choices(expires_at);

CREATE TABLE shopping_exports (
  digest TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  household_id INTEGER NOT NULL,
  lang TEXT NOT NULL,
  store TEXT COLLATE NOCASE,
  expires_at REAL NOT NULL
);
CREATE INDEX shopping_exports_expiry ON shopping_exports(expires_at);
