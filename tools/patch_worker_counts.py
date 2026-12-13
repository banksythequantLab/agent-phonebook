"""One-off patch (Dec 10 2026): true counts once the registries are imported; owners vs copied in the stats."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()


def rep(a, b):
    global s
    assert s.count(a) == 1, a[:70]
    s = s.replace(a, b)


rep('ORDER BY claimed DESC, listed_at, name LIMIT 500`).bind(...binds).all();',
    'ORDER BY claimed DESC, listed_at, name LIMIT 5000`).bind(...binds).all();')
rep('''env.DB.prepare("SELECT COUNT(*) AS agents, COUNT(DISTINCT host) AS hosts, SUM(last_ok) AS reachable FROM agents WHERE status = 'active'"),''',
    '''env.DB.prepare("SELECT COUNT(*) AS agents, COUNT(DISTINCT host) AS hosts, SUM(last_ok) AS reachable, SUM(claimed) AS claimed FROM agents WHERE status = 'active'"),''')
rep('''  return { ok: true, agents: a.results[0].agents, hosts: a.results[0].hosts, reachable_now: a.results[0].reachable || 0,''',
    '''  return { ok: true, agents: a.results[0].agents, listed_by_owner: a.results[0].claimed || 0, copied_from_public_lists: a.results[0].agents - (a.results[0].claimed || 0), hosts: a.results[0].hosts, reachable_now: a.results[0].reachable || 0,''')
open(p, "w", encoding="utf-8", newline="\n").write(s)

a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
rep('''el("div", { class: "stat" }, el("b", {}, String(s.agents)), el("span", {}, "agents listed")),''',
    '''el("div", { class: "stat" }, el("b", {}, String(s.agents)), el("span", {}, "agents listed")),
    s.copied_from_public_lists ? el("div", { class: "stat" }, el("b", {}, String(s.listed_by_owner)), el("span", {}, "listed by their owners")) : null,''')
open(a, "w", encoding="utf-8", newline="\n").write(s)
print("patched")
