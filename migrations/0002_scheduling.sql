ALTER TABLE households ADD COLUMN briefing INTEGER NOT NULL DEFAULT 1;
ALTER TABLE households ADD COLUMN last_briefing_day TEXT;
ALTER TABLE members ADD COLUMN last_inbound_at REAL;
ALTER TABLE items ADD COLUMN bought_at REAL;
CREATE INDEX due ON chores(active,next_due);
CREATE INDEX family ON members(household_id);
