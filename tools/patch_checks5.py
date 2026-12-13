"""Checks every 5 minutes with indexed queries; listing refreshes, promotion and cleanup stay at every 30 minutes."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
def sub(old, new):
    global s
    assert s.count(old) == 1, old[:70]
    s = s.replace(old, new)

sub('const CHECK_BATCH = 24;            // listings checked per scheduled run (keeps a run under the free plan\'s 50 subrequests)',
    'const CHECK_BATCH = 24;            // listings checked on a full run (every 30 min; refreshes and promotion use the other subrequests)\n'
    'const CHECK_BATCH_LIGHT = 32;      // listings checked on the light runs in between (every 5 min; checks only, under 50 subrequests)')

sub('''async function runScheduled(env) {
  const t = now();
  const stale''', '''async function runScheduled(env) {
  const t = now();
  // The cron fires every 5 minutes. Only the runs at :00 and :30 refresh listing files, promote hosts and trim old rows;
  // the others only check agents. Every query here reads a handful of rows through an index, not the whole table.
  const full = new Date().getUTCMinutes() % 30 < 5;
  if (!full) { await checkDue(env, CHECK_BATCH_LIGHT); return; }
  const stale''')

sub('''  // Copied-in entries wait six hours longer between checks, so owners' own listings are checked first.
  const due = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' ORDER BY checked_at + CASE WHEN claimed = 1 THEN 0 ELSE 21600 END LIMIT ?").bind(CHECK_BATCH).all();
  await Promise.all(due.results.map((agent) => checkAgent(env, agent).catch(() => null)));
  await scanChain''', '''  await checkDue(env, CHECK_BATCH);
  await scanChain''')

sub('''/** Build the scorecards for every listed agent''', '''/** Check the agents most due. Owners' own listings come first when not checked in the last hour; then the copied-in
 *  entries checked longest ago. Two indexed queries (agents_claimed_checked, agents_checked). */
async function checkDue(env, batch) {
  const t = now();
  const own = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' AND claimed = 1 AND checked_at < ? ORDER BY checked_at LIMIT ?").bind(t - 3600, Math.ceil(batch / 4)).all();
  const rest = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' ORDER BY checked_at LIMIT ?").bind(batch).all();
  const seen = new Set(), due = [];
  for (const a of [...own.results, ...rest.results]) if (!seen.has(a.id) && due.length < batch) { seen.add(a.id); due.push(a); }
  await Promise.all(due.map((agent) => checkAgent(env, agent).catch(() => null)));
}

/** Build the scorecards for every listed agent''')
open(p, "w", encoding="utf-8").write(s)

w = r"D:\agent-phonebook\wrangler.jsonc"
c = open(w, encoding="utf-8").read()
assert c.count('"crons": ["*/30 * * * *"]') == 1
open(w, "w", encoding="utf-8").write(c.replace('"crons": ["*/30 * * * *"]', '"crons": ["*/5 * * * *"]'))

sq = r"D:\agent-phonebook\schema.sql"
q = open(sq, encoding="utf-8").read()
if "agents_claimed_checked" not in q:
    q = q.replace("CREATE INDEX IF NOT EXISTS agents_checked ON agents(status, checked_at);",
                  "CREATE INDEX IF NOT EXISTS agents_checked ON agents(status, checked_at);\nCREATE INDEX IF NOT EXISTS agents_claimed_checked ON agents(status, claimed, checked_at);")
    open(sq, "w", encoding="utf-8").write(q)
print("patched")
