"""Verification: when an A2A card's url is only the site root and A2A fails, try the MCP server the same card names (same site only)."""
import pathlib
p = pathlib.Path(r"D:\agent-phonebook\src\worker.js")
s = p.read_text(encoding="utf-8")

old_sel = 'const rows = await env.DB.prepare("SELECT id, endpoint, protocol, host FROM agents WHERE status'
assert old_sel in s
s = s.replace(old_sel, 'const rows = await env.DB.prepare("SELECT id, endpoint, protocol, host, source FROM agents WHERE status', 1)

old = '''      if (!ok && /\\/mcp\\/?$/.test(new URL(agent.endpoint).pathname)) {   // listed as A2A, but the address is an MCP server
        const m = await mcpCheck();
        if (m.ok) { ok = true; kind = "mcp"; note = m.note + " (the listed A2A address is an MCP server)"; }
      }'''
new = '''      if (!ok && /\\/mcp\\/?$/.test(new URL(agent.endpoint).pathname)) {   // listed as A2A, but the address is an MCP server
        const m = await mcpCheck();
        if (m.ok) { ok = true; kind = "mcp"; note = m.note + " (the listed A2A address is an MCP server)"; }
      } else if (!ok && new URL(agent.endpoint).pathname === "/") {   // the card's url is only the site root: try the MCP server the card names
        const m = await cardMcpCheck();
        if (m) { ok = m.ok; if (m.ok) { kind = "mcp"; note = m.note + " (at the MCP address its agent card names)"; } }
      }'''
assert old in s
s = s.replace(old, new, 1)

i0 = s.index('  const mcpCheck = async () => {')
i1 = s.index('  };\n', i0) + 5
block = s[i0:i1]
assert block.count('await rpc(') == 3, block
block = block.replace('async () => {', 'async (call = rpc) => {', 1).replace('await rpc(', 'await call(')
s = s[:i0] + block + s[i1:]

anchor = '  try {\n    if (agent.protocol === "a2a") {\n      const r = await rpc({ jsonrpc: "2.0", id: 1, method: "message/send"'
assert anchor in s
card_fn = '''  const cardMcpCheck = async () => {   // one card read, one MCP address tried: keeps the run inside the subrequest limit
    const origin = new URL(agent.endpoint).origin;
    const path = /agent\\.json\\)/.test(agent.source || "") ? "/.well-known/agent.json" : "/.well-known/agent-card.json";
    const cr = await fetchWithTimeout(origin + path, { headers: { Accept: "application/json" } }, 10000);
    if (!cr.ok) return null;
    const cardText = (await cr.text()).slice(0, 200000);
    const base = agent.host.split(".").slice(-2).join(".");
    const urls = [...new Set((cardText.match(/https?:\\/\\/[^"'\\s\\\\]+/g) || []))]
      .filter((u) => { try { const h = new URL(u).hostname; return (h === base || h.endsWith("." + base)) && !u.includes("/.well-known/") && /\\/mcp\\/?$/.test(new URL(u).pathname); } catch { return false; } });
    if (!urls.length) return null;
    const target = urls[0];
    const rpcAt = async (body, extra = {}) => {
      const r = await fetchWithTimeout(target, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra }, body: JSON.stringify(body) }, VERIFY_TIMEOUT_MS);
      const t = await r.text();
      let data = null;
      try { data = JSON.parse(t); } catch { const line = t.split("\\n").reverse().find((l) => l.startsWith("data:")); if (line) { try { data = JSON.parse(line.slice(5)); } catch { data = null; } } }
      return { status: r.status, session: r.headers.get("mcp-session-id"), data };
    };
    return mcpCheck(rpcAt);
  };
'''
s = s.replace(anchor, card_fn + anchor, 1)
p.write_text(s, encoding="utf-8")
print("patched")
