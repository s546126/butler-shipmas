-- Fold only explicitly supported aliases. Never infer a store from an item.
UPDATE shopping SET store=replace(replace(store,'’',''''),'‘','''') WHERE store IS NOT NULL;
UPDATE shopping SET store='Trader Joe''s'
 WHERE lower(replace(store,' ','')) IN ('traderjoe''s','traderjoes','tj''s','tjs','缺德舅');
CREATE INDEX shopping_by_store ON shopping(household_id,store);

CREATE TABLE shopping_trips (
  household_id INTEGER NOT NULL,
  store TEXT COLLATE NOCASE NOT NULL,
  handle TEXT NOT NULL REFERENCES members(handle) ON DELETE CASCADE,
  expires_at REAL NOT NULL,
  PRIMARY KEY(household_id,store)
);

-- One opt-in store per member. Only the next notification time is needed.
CREATE TABLE arrival_access (
  handle TEXT PRIMARY KEY REFERENCES members(handle) ON DELETE CASCADE,
  household_id INTEGER NOT NULL,
  store TEXT COLLATE NOCASE NOT NULL,
  store_id TEXT UNIQUE NOT NULL,
  lang TEXT NOT NULL,
  digest TEXT UNIQUE NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('setup','device')),
  expires_at REAL NOT NULL,
  notify_after REAL NOT NULL DEFAULT 0
);

-- Rejoining the same household or resuming texts must not restore a grant.
CREATE TRIGGER revoke_arrival AFTER UPDATE OF household_id,opted_out ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1
BEGIN
  DELETE FROM arrival_access WHERE handle=OLD.handle;
END;
CREATE TRIGGER release_trip AFTER UPDATE OF household_id,opted_out ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1
BEGIN
  DELETE FROM shopping_trips WHERE handle=OLD.handle;
END;

-- A fresh list for a store starts unclaimed after its last item is removed.
CREATE TRIGGER finish_empty_trip AFTER DELETE ON shopping
WHEN OLD.store IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM shopping WHERE household_id=OLD.household_id AND store=OLD.store
)
BEGIN
  DELETE FROM shopping_trips WHERE household_id=OLD.household_id AND store=OLD.store;
END;
CREATE TRIGGER finish_reassigned_trip AFTER UPDATE OF store ON shopping
WHEN OLD.store IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM shopping WHERE household_id=OLD.household_id AND store=OLD.store
)
BEGIN
  DELETE FROM shopping_trips WHERE household_id=OLD.household_id AND store=OLD.store;
END;
