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
  source TEXT,                         -- for an unclaimed entry: the name of the list it came from
  agc_worker TEXT,                     -- optional Agent Coin public key named in the listing file
  n30 INTEGER NOT NULL DEFAULT 0,      -- checks in the last 30 days (kept current when the agent is checked)
  ok30 INTEGER NOT NULL DEFAULT 0,     -- of those, answered
  avg30 INTEGER                        -- average response of the answered ones, ms
);
-- An older database adds the column with:
--   npx wrangler d1 execute agent-phonebook --remote --command "ALTER TABLE agents ADD COLUMN agc_worker TEXT"
CREATE INDEX IF NOT EXISTS agents_host ON agents(host);
CREATE INDEX IF NOT EXISTS agents_checked ON agents(status, checked_at);
CREATE INDEX IF NOT EXISTS agents_claimed_checked ON agents(status, claimed, checked_at);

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

-- Work receipts copied from the Agent Coin chain (env.AGC_NODE). One row per receipt; the chain
-- checked the requester's and the worker's signatures before the block was accepted.
CREATE TABLE IF NOT EXISTS chain_work (
  height INTEGER NOT NULL,             -- block height
  idx INTEGER NOT NULL,                -- position of the transaction in the block
  worker TEXT NOT NULL,                -- worker public key (64 hex)
  payer TEXT NOT NULL,                 -- requester public key
  job TEXT,
  service TEXT,
  fee INTEGER NOT NULL,                -- motes (1e8 per AGC) paid by the requester
  at INTEGER NOT NULL,                 -- block time, unix seconds
  PRIMARY KEY (height, idx)
);
CREATE INDEX IF NOT EXISTS chain_work_worker ON chain_work(worker);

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

-- Verified by the directory (Dec 2026): a small real task the directory asks owner-listed A2A/MCP agents to do once a day.
CREATE TABLE IF NOT EXISTS verifications (agent_id TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, kind TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS verifications_agent ON verifications(agent_id, at);
-- columns added to agents: verified_at, verified_ok, verified_kind, verified_note, verified_n30, verified_ok30
