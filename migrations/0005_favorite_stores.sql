-- No coordinates or device location history. Display names are independent
-- of grocery assignment keys, so renaming a branch never moves a list.
CREATE TABLE favorite_stores (
  id TEXT PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  label TEXT NOT NULL COLLATE NOCASE,
  store TEXT NOT NULL COLLATE NOCASE,
  UNIQUE(household_id, label)
);
CREATE TABLE store_admin (
  handle TEXT PRIMARY KEY REFERENCES members(handle) ON DELETE CASCADE,
  household_id INTEGER NOT NULL,
  chat_id TEXT NOT NULL,
  digest TEXT UNIQUE NOT NULL,
  expires_at REAL NOT NULL
);
CREATE TABLE store_devices (
  favorite_id TEXT NOT NULL REFERENCES favorite_stores(id) ON DELETE CASCADE,
  handle TEXT NOT NULL REFERENCES members(handle) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  lang TEXT NOT NULL,
  expires_at REAL NOT NULL,
  notify_after REAL NOT NULL DEFAULT 0,
  leave_until REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(favorite_id, handle)
);
CREATE INDEX store_devices_by_member ON store_devices(handle);
CREATE TRIGGER forget_store_admin AFTER UPDATE OF household_id,opted_out,chat_id ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1 OR NEW.chat_id IS NOT OLD.chat_id
BEGIN
  DELETE FROM store_admin WHERE handle=OLD.handle;
END;
CREATE TRIGGER forget_store_devices AFTER UPDATE OF household_id,opted_out ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1
BEGIN
  DELETE FROM store_devices WHERE handle=OLD.handle;
END;
