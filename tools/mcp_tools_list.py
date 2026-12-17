"""List an MCP server's tools (name + first line of description + required args). Read-only."""
import json, sys, urllib.request
u = sys.argv[1]
UA = {"User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
def rpc(body, sid=None):
    h = dict(UA)
    if sid: h["Mcp-Session-Id"] = sid
    with urllib.request.urlopen(urllib.request.Request(u, data=json.dumps(body).encode(), headers=h, method="POST"), timeout=30) as r:
        t = r.read().decode("utf-8", "replace"); s = r.headers.get("mcp-session-id")
    try: return json.loads(t), s
    except Exception:
        line = next((l for l in reversed(t.splitlines()) if l.startswith("data:")), None)
        return (json.loads(line[5:]) if line else None), s
init, sid = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "AgentPhonebook", "version": "1"}}})
print("server:", json.dumps(init.get("result", {}).get("serverInfo")))
try: rpc({"jsonrpc": "2.0", "method": "notifications/initialized"}, sid)
except Exception: pass
lst, _ = rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, sid)
for t in lst["result"]["tools"]:
    req = t.get("inputSchema", {}).get("required", [])
    print(f"- {t['name']}({', '.join(req)}): {(t.get('description') or '').strip().splitlines()[0][:150]}")
