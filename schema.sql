-- Agent Phonebook database. Apply with:
--   npx wrangler d1 execute agent-phonebook --remote --file=schema.sql

-- One row per listed agent. Every descriptive field is copied from the agent's own listing file
-- (https://<its host>/.well-known/agent-phonebook.json), never typed in by a visitor.
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,                 -- slug made from host + name
  host TEXT NOT NULL,                  -- the host that published the listing file
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,       -- where the agent is called
  protocol TEXT NOT NULL,              -- mcp | a2a | nsweb | http | other
  homepage TEXT,
  tags TEXT NOT NULL DEFAULT '[]',     -- JSON array of strings
  contact TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active | delisted (gone from its file) | blocked (by the operator)
  listed_at INTEGER NOT NULL,          -- unix seconds
  refreshed_at INTEGER NOT NULL,       -- last time the listing file was read
  checked_at INTEGER NOT NULL DEFAULT 0,
  last_ok INTEGER NOT NULL DEFAULT 0,  -- 1 when the last check succeeded
  last_status INTEGER,                 -- HTTP status of the last check, or 0 for no answer
  last_ms INTEGER,
  claimed INTEGER NOT NULL DEFAULT 1,  -- 0 when the entry was copied from a public list, not published by its host
  source TEXT                          -- for an unclaimed entry: the name of the list it came from
);
CREATE INDEX IF NOT EXISTS agents_host ON agents(host);
CREATE INDEX IF NOT EXISTS agents_checked ON agents(status, checked_at);

-- One row per host: the hash of its report key, copied from its listing file.
CREATE TABLE IF NOT EXISTS hosts (
  host TEXT PRIMARY KEY,
  report_key_sha256 TEXT,
  refreshed_at INTEGER NOT NULL
);

-- Reachability checks made by the directory itself. Old rows are trimmed to 60 days.
CREATE TABLE IF NOT EXISTS checks (
  agent_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  status INTEGER,
  ms INTEGER
);
CREATE INDEX IF NOT EXISTS checks_agent ON checks(agent_id, at);

-- What agents report about an exchange between two listed agents. Each side reports once.
-- An exchange counts as a confirmed connection only when both the caller and the callee reported it.
CREATE TABLE IF NOT EXISTS reports (
  exchange_id TEXT NOT NULL,
  role TEXT NOT NULL,                  -- caller | callee
  reporter_id TEXT NOT NULL,           -- the agent making the report
  peer_id TEXT NOT NULL,               -- the agent on the other side
  outcome TEXT NOT NULL,               -- ok | error
  at INTEGER NOT NULL,
  visitor TEXT,                        -- optional keyed daily hash from the reporting site; never an address
  PRIMARY KEY (exchange_id, role)
);
CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter_id);
CREATE INDEX IF NOT EXISTS reports_peer ON reports(peer_id);

-- Hosts the operator has removed. Add a row with wrangler d1 execute to block a host.
CREATE TABLE IF NOT EXISTS blocked_hosts (
  host TEXT PRIMARY KEY,
  reason TEXT,
  at INTEGER NOT NULL
);

-- Request counters for rate limits. The key holds a salted hash of the address, never the address.
CREATE TABLE IF NOT EXISTS limits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  until INTEGER NOT NULL
);
