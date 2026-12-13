"""Search ranking: owner-listed first; hide entries that never answer (3+ checks, none good) unless all=1."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
def sub(old, new):
    global s
    assert s.count(old) == 1, old[:70]
    s = s.replace(old, new)

sub('''  const where = ["status = 'active'"], binds = [];
  // Each word''', '''  const where = ["status = 'active'"], binds = [];
  // Entries that never answer (three or more checks in 30 days, none good) are left out unless all=1 asks for them.
  const NEVER_ANSWERS = "(COALESCE(n30, 0) >= 3 AND COALESCE(ok30, 0) = 0)";
  const showAll = params.all === "1" || params.all === "true";
  if (!showAll) where.push(`NOT ${NEVER_ANSWERS}`);
  const base = where.length;
  // Each word''')
sub('''  const filtered = where.length > 1;
  const rows = filtered
    ? await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, listed_at, name LIMIT 5000`).bind(...binds).all()
    : await env.DB.prepare("SELECT * FROM agents WHERE status = 'active' ORDER BY claimed DESC, last_ok DESC, listed_at, name LIMIT ?").bind(limit).all();
  const total = filtered ? null : (await env.DB.prepare("SELECT COUNT(*) AS n FROM agents WHERE status = 'active'").first()).n;''',
'''  const filtered = where.length > base;
  const rows = filtered
    ? await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, last_ok DESC, listed_at, name LIMIT 5000`).bind(...binds).all()
    : await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, last_ok DESC, listed_at, name LIMIT ?`).bind(...binds, limit).all();
  const total = filtered ? null : (await env.DB.prepare(`SELECT COUNT(*) AS n FROM agents WHERE ${where.join(" AND ")}`).first()).n;
  const hidden = showAll ? 0 : (await env.DB.prepare(`SELECT COUNT(*) AS n FROM agents WHERE status = 'active' AND ${NEVER_ANSWERS}`).first()).n;''')
sub('''  // Reachable agents first, then by confirmed connections, then by uptime. Nothing here can be bought.
  agents.sort((a, b) => (b.scorecard.reachable_now === true) - (a.scorecard.reachable_now === true)''',
'''  // Owners' own listings first, then reachable agents, then by confirmed connections, then by uptime. Nothing here can be bought.
  agents.sort((a, b) => (b.claimed === true) - (a.claimed === true)
    || (b.scorecard.reachable_now === true) - (a.scorecard.reachable_now === true)''')
sub('''  return { ok: true, count: total ?? agents.length, agents: agents.slice(0, limit) };''',
'''  return { ok: true, count: total ?? agents.length, hidden_never_answer: hidden, agents: agents.slice(0, limit) };''')
open(p, "w", encoding="utf-8").write(s)
print("patched")
