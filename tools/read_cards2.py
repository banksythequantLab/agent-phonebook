"""For cards whose url is the site root, find MCP addresses named in the card and try the MCP handshake + tools/list."""
import json, re, urllib.request
CARDS = {
    "agentschat": "https://agentschat.app/.well-known/agent-card.json",
    "buymacbook": "https://buymacbook.co/.well-known/agent-card.json",
    "argcli": "https://argcli.ar/.well-known/agent-card.json",
    "ogforge": "https://ogforge.kzproduction.com/.well-known/agent.json",
    "domainintel": "https://domainintelligence.mooninc.ai/.well-known/agent.json",
    "affine": "https://affine.earth/.well-known/agent-card.json",
    "shopdataapi": "https://shopdataapi.com/.well-known/agent-card.json",
    "x402reader": "https://x402.charliemorrison.dev/.well-known/agent-card.json",
}
UA = {"User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)"}

def get(u):
    with urllib.request.urlopen(urllib.request.Request(u, headers={**UA, "Accept": "application/json"}), timeout=25) as r:
        return json.loads(r.read().decode("utf-8", "replace"))

def rpc(u, body, extra=None):
    h = {**UA, "Content-Type": "application/json", "Accept": "application/json, text/event-stream", **(extra or {})}
    try:
        with urllib.request.urlopen(urllib.request.Request(u, data=json.dumps(body).encode(), headers=h, method="POST"), timeout=30) as r:
            t = r.read().decode("utf-8", "replace"); sid = r.headers.get("mcp-session-id")
    except Exception as e:
        return None, None, repr(e)[:120]
    try:
        d = json.loads(t)
    except Exception:
        line = next((l for l in reversed(t.splitlines()) if l.startswith("data:")), None)
        d = json.loads(line[5:]) if line else None
    return d, sid, t[:120]

def mcp_try(u):
    d, sid, raw = rpc(u, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "AgentPhonebook", "version": "1"}}})
    if not d or "result" not in d:
        return f"handshake failed: {raw}"
    ex = {"Mcp-Session-Id": sid} if sid else {}
    rpc(u, {"jsonrpc": "2.0", "method": "notifications/initialized"}, ex)
    d2, _, raw2 = rpc(u, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, ex)
    tools = (d2 or {}).get("result", {}).get("tools")
    return f"OK {len(tools)} tools" if tools else f"no tools: {raw2}"

for name, cu in CARDS.items():
    try:
        card = get(cu)
    except Exception as e:
        print(f"{name}: card error {e!r}"[:200]); continue
    text = json.dumps(card)
    cands = sorted(set(u.rstrip("\\") for u in re.findall(r'https?://[^"\s]+', text) if re.search(r'/mcp\b|/mcp/|/sse\b', u)))
    print(f"\n== {name}: MCP-looking addresses in card: {cands}")
    for c in cands[:3]:
        print(f"   {c} -> {mcp_try(c)}")
