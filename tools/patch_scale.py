"""One-off patch (Dec 10 2026): scale to ~15,000 agents on the free plan.
- Each agent's 30-day check summary is kept on its own row (n30, ok30, avg30), updated when it is checked,
  so list views no longer aggregate the whole checks table.
- The default listing (no search words) reads only the rows it shows; list, search and stats answers are
  cached at the edge for five minutes.
Run once before deploying:  npx wrangler d1 execute agent-phonebook --remote --file=tools/scale_migration.sql
"""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()


def rep(old, new):
    global s
    assert s.count(old) == 1, old[:80]
    s = s.replace(old, new)


# 1. keep the 30-day summary on the agent's row
rep('''    env.DB.prepare("UPDATE agents SET checked_at = ?, last_ok = ?, last_status = ?, last_ms = ? WHERE id = ?").bind(t, ok ? 1 : 0, status, ms, agent.id),
  ]);''', '''    env.DB.prepare("UPDATE agents SET checked_at = ?, last_ok = ?, last_status = ?, last_ms = ? WHERE id = ?").bind(t, ok ? 1 : 0, status, ms, agent.id),
  ]);
  // The 30-day summary lives on the agent's row, so lists never add up the whole checks table.
  await env.DB.prepare("UPDATE agents SET n30 = (SELECT COUNT(*) FROM checks WHERE agent_id = ?1 AND at >= ?2), ok30 = (SELECT COALESCE(SUM(ok), 0) FROM checks WHERE agent_id = ?1 AND at >= ?2), " +
    "avg30 = (SELECT CAST(AVG(ms) AS INTEGER) FROM checks WHERE agent_id = ?1 AND at >= ?2 AND ok = 1) WHERE id = ?1").bind(agent.id, t - UPTIME_WINDOW_S).run();''')

# 2. scorecards no longer read the checks table
rep('''  const [checks, confirmed, reported, paid, cursor] = await env.DB.batch([
    env.DB.prepare("SELECT agent_id, COUNT(*) AS n, SUM(ok) AS good, CAST(AVG(CASE WHEN ok = 1 THEN ms END) AS INTEGER) AS avg_ms FROM checks WHERE at >= ? GROUP BY agent_id").bind(since),
''', '''  const [confirmed, reported, paid, cursor] = await env.DB.batch([
''')
rep('''  for (const r of checks.results) {
    const c = card(r.agent_id).checks;
    c.total = r.n; c.ok = r.good || 0; c.average_ms = r.avg_ms;
    c.uptime_percent = r.n ? Math.round((1000 * (r.good || 0)) / r.n) / 10 : null;
  }
''', '')
rep('''  const since = now() - UPTIME_WINDOW_S;
  const [confirmed''', '''  const [confirmed''')
rep('''const publicAgent = (row, cards, site) => {
  const card = cards.get(row.id) || { checks: { window_days: 30, total: 0, ok: 0, uptime_percent: null, average_ms: null }, connections: { confirmed: 0, confirmed_ok: 0, calls_made: 0, calls_received: 0, partners: 0, visitors: 0, self_reported_unconfirmed: 0 } };''',
    '''const publicAgent = (row, cards, site) => {
  const card = cards.get(row.id) || { connections: { confirmed: 0, confirmed_ok: 0, calls_made: 0, calls_received: 0, partners: 0, visitors: 0, self_reported_unconfirmed: 0 } };
  const n = row.n30 || 0, good = row.ok30 || 0;
  card.checks = { window_days: UPTIME_WINDOW_S / 86400, total: n, ok: good, uptime_percent: n ? Math.round((1000 * good) / n) / 10 : null, average_ms: row.avg30 ?? null };''')

# 3. the default listing reads only what it shows; filtered searches still scan
rep('''  const rows = await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, listed_at, name LIMIT 5000`).bind(...binds).all();''',
    '''  const filtered = where.length > 1;
  const rows = filtered
    ? await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, listed_at, name LIMIT 5000`).bind(...binds).all()
    : await env.DB.prepare("SELECT * FROM agents WHERE status = 'active' ORDER BY claimed DESC, last_ok DESC, listed_at, name LIMIT ?").bind(limit).all();
  const total = filtered ? null : (await env.DB.prepare("SELECT COUNT(*) AS n FROM agents WHERE status = 'active'").first()).n;''')
rep('''  return { ok: true, count: agents.length, agents: agents.slice(0, limit) };''',
    '''  return { ok: true, count: total ?? agents.length, agents: agents.slice(0, limit) };''')

# 4. cache list, search and stats answers for five minutes
rep('''      if (path === "/api/stats") return json(await stats(env));''',
    '''      if (path === "/api/stats") return cached(request, 300, async () => json(await stats(env)));''')
rep('''      if (path === "/api/agents" && request.method === "GET") return json(await searchAgents(env, Object.fromEntries(url.searchParams)));''',
    '''      if (path === "/api/agents" && request.method === "GET") return cached(request, 300, async () => json(await searchAgents(env, Object.fromEntries(url.searchParams))));''')
rep('''export default {''', '''/** Answer a GET from the edge cache when a copy younger than maxAge seconds exists; otherwise build it and keep it. */
async function cached(request, maxAge, build) {
  const cache = caches.default, key = new Request(request.url, { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await build();
  if (response.status === 200) {
    const copy = new Response(response.clone().body, response);
    copy.headers.set("Cache-Control", `public, max-age=${maxAge}`);
    await cache.put(key, copy);
  }
  return response;
}

export default {''')
open(p, "w", encoding="utf-8", newline="\n").write(s)

open(r"D:\agent-phonebook\tools\scale_migration.sql", "w", encoding="utf-8", newline="\n").write("""-- Dec 10 2026: each agent's 30-day check summary on its own row (see tools/patch_scale.py).
ALTER TABLE agents ADD COLUMN n30 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN ok30 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN avg30 INTEGER;
UPDATE agents SET
  n30 = (SELECT COUNT(*) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000),
  ok30 = (SELECT COALESCE(SUM(ok), 0) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000),
  avg30 = (SELECT CAST(AVG(ms) AS INTEGER) FROM checks c WHERE c.agent_id = agents.id AND c.at >= unixepoch() - 2592000 AND c.ok = 1);
CREATE INDEX IF NOT EXISTS agents_list ON agents(status, claimed, last_ok);
""")
s2 = open(r"D:\agent-phonebook\schema.sql", encoding="utf-8").read()
if "n30" not in s2:
    s2 = s2.replace("  agc_worker TEXT                      -- optional Agent Coin public key named in the listing file\n);",
                    "  agc_worker TEXT,                     -- optional Agent Coin public key named in the listing file\n"
                    "  n30 INTEGER NOT NULL DEFAULT 0,      -- checks in the last 30 days (kept current when the agent is checked)\n"
                    "  ok30 INTEGER NOT NULL DEFAULT 0,     -- of those, answered\n"
                    "  avg30 INTEGER                        -- average response of the answered ones, ms\n);")
    assert "n30" in s2
    open(r"D:\agent-phonebook\schema.sql", "w", encoding="utf-8", newline="\n").write(s2)
print("patched")
