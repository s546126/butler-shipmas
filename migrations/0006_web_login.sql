-- Web sign-in is opt-in. A provider identity alone confers no household access.
CREATE TABLE web_flows (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  lang TEXT NOT NULL,
  expires_at REAL NOT NULL
);
CREATE INDEX web_flow_expiry ON web_flows(expires_at);

CREATE TABLE web_sessions (
  digest TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  provider TEXT NOT NULL,
  expires_at REAL NOT NULL
);
CREATE INDEX web_session_expiry ON web_sessions(expires_at);
CREATE INDEX web_session_subject ON web_sessions(subject);

CREATE TABLE web_codes (
  handle TEXT PRIMARY KEY REFERENCES members(handle) ON DELETE CASCADE,
  household_id INTEGER NOT NULL,
  chat_id TEXT NOT NULL,
  digest TEXT UNIQUE NOT NULL,
  expires_at REAL NOT NULL
);
CREATE TABLE web_links (
  subject TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  handle TEXT NOT NULL REFERENCES members(handle) ON DELETE CASCADE,
  household_id INTEGER NOT NULL,
  UNIQUE(handle, provider)
);
CREATE TRIGGER web_forget_code AFTER UPDATE OF household_id,opted_out,chat_id ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1 OR NEW.chat_id IS NOT OLD.chat_id
BEGIN
  DELETE FROM web_codes WHERE handle=OLD.handle;
END;
CREATE TRIGGER web_forget_link AFTER UPDATE OF household_id,opted_out ON members
WHEN NEW.household_id<>OLD.household_id OR NEW.opted_out=1
BEGIN
  DELETE FROM web_links WHERE handle=OLD.handle;
END;
CREATE TRIGGER web_forget_sessions AFTER DELETE ON web_links
BEGIN
  DELETE FROM web_sessions WHERE subject=OLD.subject;
END;
-- Only a successful binding consumes the pending code. Simultaneous
-- attempts are serialized within the insert, including this trigger.
CREATE TRIGGER web_consume_code AFTER INSERT ON web_links
BEGIN
  DELETE FROM web_codes WHERE handle=NEW.handle;
END;
