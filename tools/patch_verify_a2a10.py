"""Verification: accept A2A 1.0 answers, fall back to SendMessage (A2A 1.0), try MCP on /mcp endpoints, shorter check text."""
import pathlib
p = pathlib.Path(r"D:\agent-phonebook\src\worker.js")
s = p.read_text(encoding="utf-8")
start = s.index('  let ok = false, note = "";\n  try {\n    if (agent.protocol === "a2a") {')
end = s.index('  } catch (error) { ok = false; note = `no answer within ${VERIFY_TIMEOUT_MS / 1000} s`; }')
new = '''  let ok = false, note = "", kind = agent.protocol;
  const text = "Agent Phonebook check (directory.banksyai.com): in one sentence, what can you do?";   // under 100 characters: some agents cap input
  const answered = (d) => {   // A2A 0.3 returns the Message or Task itself; A2A 1.0 wraps it as {message} or {task}
    const res = d && !d.error && d.result;
    if (!res) return null;
    if (res.message || res.task) return res.task ? "task" : "message";
    if (res.kind === "message" || res.kind === "task") return res.kind;
    if (Array.isArray(res.parts)) return "message";
    return res.status ? "task" : null;
  };
  const mcpCheck = async () => {
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "AgentPhonebook", version: "1" } } });
    if (!init.data || !init.data.result) return { ok: false, note: `MCP handshake failed (HTTP ${init.status})` };
    const extra = init.session ? { "Mcp-Session-Id": init.session } : {};
    await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, extra).catch(() => null);
    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, extra);
    const tools = list.data && list.data.result && list.data.result.tools;
    const good = Array.isArray(tools) && tools.length > 0;
    return { ok: good, note: good ? `listed ${tools.length} tool${tools.length === 1 ? "" : "s"} over MCP` : `MCP tools/list returned no tools (HTTP ${list.status})` };
  };
  try {
    if (agent.protocol === "a2a") {
      const r = await rpc({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: crypto.randomUUID(), kind: "message",
        parts: [{ kind: "text", text }], metadata: { phonebook_check: true } } } }, { "A2A-Version": "0.3" });
      let how = answered(r.data);
      let last = r;
      if (!how && r.status === 200 && r.data && r.data.error) {   // the agent speaks A2A 1.0: SendMessage
        const r1 = await rpc({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: { message: { role: "ROLE_USER", messageId: crypto.randomUUID(),
          parts: [{ text }], metadata: { phonebook_check: true } } } }, { "A2A-Version": "1.0" });
        how = answered(r1.data);
        if (how) note = how === "task" ? "answered an A2A 1.0 message (as a task)" : "answered an A2A 1.0 message";
        else last = r1;
      } else if (how) {
        note = how === "task" ? "answered an A2A message (as a task)" : "answered an A2A message";
      }
      ok = !!how;
      if (!ok && /\\/mcp\\/?$/.test(new URL(agent.endpoint).pathname)) {   // listed as A2A, but the address is an MCP server
        const m = await mcpCheck();
        if (m.ok) { ok = true; kind = "mcp"; note = m.note + " (the listed A2A address is an MCP server)"; }
      }
      if (!ok) note = `A2A message not answered (HTTP ${last.status}${last.data && last.data.error ? ", error " + (last.data.error.code ?? "") : ""})`;
    } else if (agent.protocol === "mcp") {
      ({ ok, note } = await mcpCheck());
    }
'''
s = s[:start] + new + s[end:]
s = s.replace('  } catch (error) { ok = false; note = `no answer within ${VERIFY_TIMEOUT_MS / 1000} s`; }\n  const kind = agent.protocol;\n',
              '  } catch (error) { ok = false; note = `no answer within ${VERIFY_TIMEOUT_MS / 1000} s`; }\n', 1)
assert "const kind = agent.protocol;" not in s[start:start + 6000]
p.write_text(s, encoding="utf-8")
print("patched")
