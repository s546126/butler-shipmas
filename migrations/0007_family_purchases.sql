-- Snapshot only new household purchase reports and deliberately shared entries.
-- Independent of the moving inventory balance and of device-local receipts.
CREATE TABLE family_purchases (
  id TEXT PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  reporter_key TEXT NOT NULL,
  buyer TEXT NOT NULL DEFAULT '',
  item TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  shop TEXT NOT NULL DEFAULT '',
  purchased TEXT NOT NULL DEFAULT '',
  logged_day TEXT NOT NULL,
  best_before TEXT NOT NULL DEFAULT '',
  recorded_at REAL NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('sms','entry')),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX purchases_by_family ON family_purchases(household_id,coalesce(nullif(purchased,''),logged_day) DESC,recorded_at DESC,id);
CREATE INDEX purchases_by_date ON family_purchases(household_id,best_before);
