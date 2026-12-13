"""One-off patch (Dec 10 2026): imported registry entries, owner removal, scoped delisting."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()


def rep(a, b, n=1):
    global s
    assert s.count(a) == n, (a[:70], s.count(a))
    s = s.replace(a, b)


# 1. The challenge-list import delists only its own entries (other imported lists are left alone), and never revives a removed one.
rep('''    statements.push(env.DB.prepare("UPDATE agents SET name = ?, description = ?, homepage = ?, status = 'active', refreshed_at = ? WHERE id = ? AND claimed = 0").bind(name, description, site.href, t, id));''',
    '''    statements.push(env.DB.prepare("UPDATE agents SET name = ?, description = ?, homepage = ?, status = CASE WHEN status = 'removed' THEN 'removed' ELSE 'active' END, refreshed_at = ? WHERE id = ? AND claimed = 0").bind(name, description, site.href, t, id));''')
rep('''  if (rows.length) statements.push(env.DB.prepare("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND status = 'active' AND refreshed_at < ?").bind(t));''',
    '''  if (rows.length) statements.push(env.DB.prepare("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND status = 'active' AND source = ? AND refreshed_at < ?").bind(source, t));''')

# 2. An unclaimed entry is checked the way its protocol answers, not only with a plain GET.
rep('''  if (agent.claimed === 0) return { urls: [agent.endpoint], ok: (s) => s >= 200 && s < 400 };
  const origin = new URL(agent.endpoint).origin;''',
    '''  const origin = new URL(agent.endpoint).origin;
  if (agent.claimed === 0 && agent.protocol === "mcp") return { urls: [agent.endpoint], ok: (s) => s > 0 && s < 500 && s !== 404 };
  if (agent.claimed === 0 && agent.protocol === "a2a") return { urls: [origin + "/.well-known/agent-card.json", origin + "/.well-known/agent.json", agent.endpoint], ok: (s) => s >= 200 && s < 400 || s === 405 };
  if (agent.claimed === 0) return { urls: [agent.endpoint], ok: (s) => s >= 200 && s < 400 };''')

# 3. Anyone may remove an unclaimed entry (it was copied in; nobody vouched for it). A claimed entry is
#    removed only by taking it out of its host's listing file. Removed entries stay out of later imports.
rep('''      if (path.startsWith("/api/agents/") && request.method === "GET") {''',
    '''      if (path.startsWith("/api/agents/") && path.endsWith("/remove") && request.method === "POST") {
        const id = decodeURIComponent(path.slice("/api/agents/".length, -"/remove".length));
        if (await overLimit(env, await callerKey(request, "remove"), 10, 86400)) return fail(429, "Too many removals from this address today.");
        const row = await env.DB.prepare("SELECT id, claimed, status FROM agents WHERE id = ?").bind(id).first();
        if (!row) return fail(404, "No such entry.");
        if (row.claimed !== 0) return fail(409, "This entry was published by its own host. It leaves the directory when it leaves that host's listing file.");
        await env.DB.prepare("UPDATE agents SET status = 'removed' WHERE id = ? AND claimed = 0").bind(id).run();
        return json({ ok: true, id, status: "removed", note: "Removed. It will not come back from the public list it was copied from. If its host later publishes a listing file, that entry is listed." });
      }
      if (path.startsWith("/api/agents/") && request.method === "GET") {''')
open(p, "w", encoding="utf-8", newline="\n").write(s)

a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
rep('''" and your own entry replaces this one, or open an issue on the directory's repository to have it removed.") : null,''',
    '''" and your own entry replaces this one. Or remove it: ", el("button", { type: "button", class: "linkish", onclick: async (ev) => {
      if (!confirm("Remove this unclaimed entry from the directory? It will not be copied in again.")) return;
      ev.target.disabled = true;
      const r = await fetch("/api/agents/" + encodeURIComponent(a.id) + "/remove", { method: "POST" }).then((x) => x.json()).catch(() => ({ ok: false, reason: "No answer." }));
      ev.target.replaceWith(el("span", {}, r.ok ? "Removed." : (r.reason || "Could not remove it.")));
    } }, "remove this entry"), ".") : null,''')
open(a, "w", encoding="utf-8", newline="\n").write(s)
print("patched")
