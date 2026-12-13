import json, re, sys
t = open(r"D:\agent-phonebook\tail.log", encoding="utf-8", errors="replace").read()
# wrangler tail --format json prints one pretty JSON object per event; split on top-level braces
objs, depth, start = [], 0, None
for i, ch in enumerate(t):
    if ch == "{":
        if depth == 0: start = i
        depth += 1
    elif ch == "}":
        depth -= 1
        if depth == 0 and start is not None:
            try: objs.append(json.loads(t[start:i + 1]))
            except Exception: pass
for o in objs:
    ev = o.get("event") or {}
    if "cron" in ev or o.get("exceptions") or o.get("outcome") not in (None, "ok"):
        print(o.get("eventTimestamp"), ev.get("cron"), o.get("outcome"), [e.get("message", "")[:200] for e in o.get("exceptions", [])], [str(l.get("message"))[:150] for l in o.get("logs", [])][:3])
print("events", len(objs), "cron events", sum(1 for o in objs if "cron" in (o.get("event") or {})))
