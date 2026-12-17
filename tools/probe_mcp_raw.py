"""Show the raw MCP initialize answer from one endpoint (read-only)."""
import json, sys, urllib.request
u = sys.argv[1]
body = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "AgentPhonebook", "version": "1"}}}
for accept in ("application/json, text/event-stream", "application/json"):
    req = urllib.request.Request(u, data=json.dumps(body).encode(), method="POST", headers={"Content-Type": "application/json", "Accept": accept, "User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print(f"[{accept}] HTTP {r.status} ct={r.headers.get('content-type')}\n{r.read(800).decode('utf-8','replace')}\n")
    except Exception as e:
        print(f"[{accept}] {e!r}"[:300])
