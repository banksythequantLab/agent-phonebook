"""Print full description + input schema for named tools on an MCP server. Read-only."""
import json, sys, urllib.request
u, names = sys.argv[1], sys.argv[2].split(",")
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
_, sid = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "AgentPhonebook", "version": "1"}}})
lst, _ = rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, sid)
for t in lst["result"]["tools"]:
    if t["name"] in names:
        print(f"=== {t['name']}\n{t.get('description')}\nschema: {json.dumps(t.get('inputSchema'))[:600]}\n")
