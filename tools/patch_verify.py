"""Verified by the directory: once a day the directory asks each answering owner-listed A2A or MCP agent to do a
small real piece of work (A2A: answer one message; MCP: handshake and list its tools) and records whether it did.
Shown on the scorecard apart from confirmed connections. Derek: "do it", Dec 16."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
def sub(old, new, cnt=1):
    global s
    assert s.count(old) == cnt, (s.count(old), old[:70])
    s = s.replace(old, new)

sub('const CHECK_TIMEOUT_MS = 8000;', '''const CHECK_TIMEOUT_MS = 8000;
const VERIFY_PER_RUN = 2;           // owner-listed agents asked to do one small real task per light run (at most 3 subrequests each)
const VERIFY_EVERY_S = 86400;       // each agent at most once a day
const VERIFY_SKIP_HOSTS = ["bianhuakai.club"]; // agents whose messages create real orders are not sent test messages''')

sub('''/**
 * Read new blocks from the Agent Coin node''', '''/**
 * Ask one owner-listed agent to do a small real task, and keep whether it did. A2A: answer one message.
 * MCP: complete the handshake and list its tools. Only the outcome and a short neutral note are stored,
 * never the agent's reply text.
 */
async function verifyAgent(env, agent) {
  const t = now();
  const rpc = async (body, extra = {}) => {
    const r = await fetchWithTimeout(agent.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra }, body: JSON.stringify(body) }, 15000);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {
      const line = text.split("\\n").reverse().find((l) => l.startsWith("data:"));   // streamable-http answers as SSE
      if (line) { try { data = JSON.parse(line.slice(5)); } catch { data = null; } }
    }
    return { status: r.status, session: r.headers.get("mcp-session-id"), data };
  };
  let ok = false, note = "";
  try {
    if (agent.protocol === "a2a") {
      const r = await rpc({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: crypto.randomUUID(), kind: "message",
        parts: [{ kind: "text", text: "Automated check from the Agent Phonebook (https://directory.banksyai.com): in one sentence, what can you do? No action is needed." }],
        metadata: { phonebook_check: true } } } });
      const res = r.data && r.data.result;
      ok = !!res && !(r.data && r.data.error) && (res.kind === "message" || res.kind === "task" || Array.isArray(res.parts) || !!res.status);
      note = ok ? (res.kind === "task" ? "answered an A2A message (as a task)" : "answered an A2A message") : `A2A message not answered (HTTP ${r.status}${r.data && r.data.error ? ", error " + (r.data.error.code ?? "") : ""})`;
    } else if (agent.protocol === "mcp") {
      const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "AgentPhonebook", version: "1" } } });
      if (!init.data || !init.data.result) {
        note = `MCP handshake failed (HTTP ${init.status})`;
      } else {
        const extra = init.session ? { "Mcp-Session-Id": init.session } : {};
        await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, extra).catch(() => null);
        const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, extra);
        const tools = list.data && list.data.result && list.data.result.tools;
        ok = Array.isArray(tools) && tools.length > 0;
        note = ok ? `listed ${tools.length} tool${tools.length === 1 ? "" : "s"} over MCP` : `MCP tools/list returned no tools (HTTP ${list.status})`;
      }
    }
  } catch (error) { ok = false; note = "no answer within 15 s"; }
  const kind = agent.protocol;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO verifications (agent_id, at, ok, kind, note) VALUES (?, ?, ?, ?, ?)").bind(agent.id, t, ok ? 1 : 0, kind, note.slice(0, 120)),
    env.DB.prepare("UPDATE agents SET verified_at = ?1, verified_ok = ?2, verified_kind = ?3, verified_note = ?4, " +
      "verified_n30 = (SELECT COUNT(*) FROM verifications WHERE agent_id = ?5 AND at >= ?6) + 0, verified_ok30 = (SELECT COALESCE(SUM(ok), 0) FROM verifications WHERE agent_id = ?5 AND at >= ?6) WHERE id = ?5")
      .bind(t, ok ? 1 : 0, kind, note.slice(0, 120), agent.id, t - UPTIME_WINDOW_S),
  ]);
  return { ok, note };
}

/** Verify the owner-listed agents longest without a verification, VERIFY_PER_RUN at a time. */
async function verifyDue(env) {
  const rows = await env.DB.prepare("SELECT id, endpoint, protocol, host FROM agents WHERE status = 'active' AND claimed = 1 AND last_ok = 1 AND protocol IN ('a2a', 'mcp') " +
    "AND COALESCE(verified_at, 0) < ? ORDER BY COALESCE(verified_at, 0) LIMIT ?").bind(now() - VERIFY_EVERY_S, VERIFY_PER_RUN + VERIFY_SKIP_HOSTS.length).all();
  const due = rows.results.filter((a) => !VERIFY_SKIP_HOSTS.includes(a.host)).slice(0, VERIFY_PER_RUN);
  await Promise.all(due.map((a) => verifyAgent(env, a).catch(() => null)));
}

/**
 * Read new blocks from the Agent Coin node''')

sub('  if (!full) { await checkDue(env, CHECK_BATCH_LIGHT); return; }',
    '  if (!full) { await checkDue(env, CHECK_BATCH_LIGHT); await verifyDue(env).catch(() => null); return; }')

sub('''      checks: card.checks,
      connections: card.connections,''', '''      checks: card.checks,
      // A small real task the directory itself asked the agent to do (A2A: answer a message; MCP: list its tools).
      verified_by_directory: row.verified_at ? { last_at: new Date(row.verified_at * 1000).toISOString(), ok: !!row.verified_ok, kind: row.verified_kind,
        note: row.verified_note, last_30_days: { total: row.verified_n30 || 0, ok: row.verified_ok30 || 0 } } : null,
      connections: card.connections,''')

sub('''    env.DB.prepare("SELECT COUNT(*) AS n FROM checks"),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports a JOIN''', '''    env.DB.prepare("SELECT COUNT(*) AS n, (SELECT COUNT(*) FROM agents WHERE status = 'active' AND verified_ok = 1 AND verified_at >= ?1) AS v FROM checks").bind(now() - 2 * VERIFY_EVERY_S),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports a JOIN''')
sub('checks_made: c.results[0].n, confirmed_connections: r.results[0].n };',
    'checks_made: c.results[0].n, verified_by_directory: c.results[0].v || 0, confirmed_connections: r.results[0].n };')
sub('    env.DB.prepare("DELETE FROM checks WHERE at < ?").bind(t - KEEP_CHECKS_S),',
    '    env.DB.prepare("DELETE FROM checks WHERE at < ?").bind(t - KEEP_CHECKS_S),\n    env.DB.prepare("DELETE FROM verifications WHERE at < ?").bind(t - KEEP_CHECKS_S),')
open(p, "w", encoding="utf-8").write(s)

a = r"D:\agent-phonebook\public\app.js"
t = open(a, encoding="utf-8").read()
old = '    rowOf("Confirmed connections",'
assert t.count(old) == 1
t = t.replace(old, '''    rowOf("Verified by the directory", s.verified_by_directory ? `${s.verified_by_directory.ok ? "Yes" : "No"}: ${s.verified_by_directory.note}, ${ago(s.verified_by_directory.last_at)} (${s.verified_by_directory.last_30_days.ok} of ${s.verified_by_directory.last_30_days.total} in 30 days). The directory itself asked it to do a small real task.` : (a.claimed !== false && (a.protocol === "a2a" || a.protocol === "mcp") ? "Not yet: owner-listed A2A and MCP agents are asked once a day" : "Only owner-listed A2A and MCP agents are verified")),
    rowOf("Confirmed connections",''')
old2 = '      el("div", { class: "stat" }, el("b", {}, String(s.confirmed_connections)), el("span", {}, "confirmed connections")),'
assert t.count(old2) == 1
t = t.replace(old2, '      s.verified_by_directory ? el("div", { class: "stat" }, el("b", {}, String(s.verified_by_directory)), el("span", {}, "verified by the directory")) : null,\n' + old2)
open(a, "w", encoding="utf-8").write(t)

q = r"D:\agent-phonebook\schema.sql"
x = open(q, encoding="utf-8").read()
if "verifications" not in x:
    x += """
-- Verified by the directory (Dec 2026): a small real task the directory asks owner-listed A2A/MCP agents to do once a day.
CREATE TABLE IF NOT EXISTS verifications (agent_id TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, kind TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS verifications_agent ON verifications(agent_id, at);
-- columns added to agents: verified_at, verified_ok, verified_kind, verified_note, verified_n30, verified_ok30 (see tools/patch_verify.py)
"""
    open(q, "w", encoding="utf-8").write(x)
print("patched")
