a = r"D:\agent-phonebook\public\app.js"
t = open(a, encoding="utf-8").read()
old = '      rowOf("Average response", s.checks.average_ms === null ? "n/a" : s.checks.average_ms + " ms"),\n'
assert t.count(old) == 1
row = ('      rowOf("Verified by the directory", s.verified_by_directory ? `${s.verified_by_directory.ok ? "Yes" : "No"}: '
       '${s.verified_by_directory.note}, ${ago(s.verified_by_directory.last_at)} (${s.verified_by_directory.last_30_days.ok} of '
       '${s.verified_by_directory.last_30_days.total} in 30 days). The directory asked it to do one small real task.` : '
       '(a.claimed !== false && (a.protocol === "a2a" || a.protocol === "mcp") ? "Not yet: owner-listed A2A and MCP agents are asked once a day" '
       ': "Only owner-listed A2A and MCP agents are verified")),\n')
t = t.replace(old, old + row)
old2 = '      el("div", { class: "stat" }, el("b", {}, String(s.confirmed_connections)), el("span", {}, "confirmed connections")),'
assert t.count(old2) == 1
t = t.replace(old2, '      s.verified_by_directory ? el("div", { class: "stat" }, el("b", {}, String(s.verified_by_directory)), el("span", {}, "verified by the directory")) : null,\n' + old2)
open(a, "w", encoding="utf-8").write(t)

q = r"D:\agent-phonebook\schema.sql"
x = open(q, encoding="utf-8").read()
if "verifications" not in x:
    x += ("\n-- Verified by the directory (Dec 2026): a small real task the directory asks owner-listed A2A/MCP agents to do once a day.\n"
          "CREATE TABLE IF NOT EXISTS verifications (agent_id TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, kind TEXT, note TEXT);\n"
          "CREATE INDEX IF NOT EXISTS verifications_agent ON verifications(agent_id, at);\n"
          "-- columns added to agents: verified_at, verified_ok, verified_kind, verified_note, verified_n30, verified_ok30\n")
    open(q, "w", encoding="utf-8").write(x)
print("ui patched")
