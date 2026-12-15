
CREATE TABLE IF NOT EXISTS households (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
    handle TEXT PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id),
    lang TEXT,
    chat_id TEXT,
    opted_out INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
    household_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    qty REAL,
    unit TEXT,
    updated_by TEXT,
    updated_at REAL NOT NULL,
    PRIMARY KEY (household_id, key)
);
CREATE TABLE IF NOT EXISTS shopping (
    household_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    qty REAL,
    unit TEXT,
    added_by TEXT,
    added_at REAL NOT NULL,
    PRIMARY KEY (household_id, key)
);
CREATE TABLE IF NOT EXISTS events (
    event_id TEXT PRIMARY KEY,
    received_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS inv_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    household_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,          -- bought | used | out | have
    qty REAL,
    unit TEXT,
    by TEXT,
    at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS inv_log_hk ON inv_log(household_id, key, at);
CREATE TABLE IF NOT EXISTS chores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    household_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    rule TEXT NOT NULL,          -- JSON schedule rule, see app/chores.py
    lang TEXT NOT NULL DEFAULT 'zh',
    next_due REAL,
    pending INTEGER NOT NULL DEFAULT 0,
    nags INTEGER NOT NULL DEFAULT 0,
    last_sent REAL,
    last_done REAL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS menus (
    household_id INTEGER NOT NULL,
    day TEXT NOT NULL,           -- local date YYYY-MM-DD
    recipe TEXT NOT NULL,
    shown TEXT NOT NULL DEFAULT '[]',  -- JSON list of recipe ids already offered that day
    PRIMARY KEY (household_id, day)
);
CREATE TABLE IF NOT EXISTS week_plans (
    household_id INTEGER PRIMARY KEY,
    start_day TEXT NOT NULL,
    recipes TEXT NOT NULL,       -- JSON list of recipe ids
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    handle TEXT,
    chat_id TEXT,
    direction TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT,
    created_at REAL NOT NULL
);
