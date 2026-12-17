"""Print the address fields from the agent cards of agents whose directory endpoint looks wrong."""
import json, urllib.request
CARDS = [
    "https://agentschat.app/.well-known/agent-card.json",
    "https://buymacbook.co/.well-known/agent-card.json",
    "https://argcli.ar/.well-known/agent-card.json",
    "https://ogforge.kzproduction.com/.well-known/agent.json",
    "https://domainintelligence.mooninc.ai/.well-known/agent.json",
    "https://affine.earth/.well-known/agent-card.json",
    "https://shopdataapi.com/.well-known/agent-card.json",
    "https://x402.charliemorrison.dev/.well-known/agent-card.json",
]
KEYS = ("url", "preferredTransport", "protocolVersion", "supportedInterfaces", "additionalInterfaces", "endpoints", "endpoint", "a2a", "api")
for u in CARDS:
    try:
        req = urllib.request.Request(u, headers={"User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)", "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=25) as r:
            card = json.loads(r.read().decode("utf-8", "replace"))
        shown = {k: card[k] for k in KEYS if k in card}
        print(f"\n== {u}\n   keys: {sorted(card.keys())}\n   {json.dumps(shown)[:700]}")
    except Exception as e:
        print(f"\n== {u}\n   ERROR {e!r}"[:300])
