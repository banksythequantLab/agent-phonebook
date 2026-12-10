-- Dec 10 2026: each agent's 30-day check summary on its own row (see tools/patch_scale.py).
ALTER TABLE agents ADD COLUMN n30 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN ok30 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN avg30 INTEGER;
UPDATE agents SET
  n30 = (SELECT COUNT(*) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000),
  ok30 = (SELECT COALESCE(SUM(ok), 0) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000),
  avg30 = (SELECT CAST(AVG(ms) AS INTEGER) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000 AND c.ok = 1);
CREATE INDEX IF NOT EXISTS agents_list ON agents(status, claimed, last_ok);
