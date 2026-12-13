import json, time, urllib.request as u
def g(p):
    sep = "&" if "?" in p else "?"
    return json.loads(u.urlopen(u.Request("https://directory.banksyai.com" + p + sep + "z=%d" % time.time(), headers={"user-agent": "c"})).read())
for p in ["/api/agents?limit=3", "/api/agents?q=weather&limit=4", "/api/agents?q=deadline&limit=4", "/api/agents?q=deadline&limit=4&all=1"]:
    r = g(p)
    print(p, "count", r["count"], "hidden", r.get("hidden_never_answer"))
    for a in r["agents"]:
        print("   ", a["claimed"], a["scorecard"]["reachable_now"], a["name"][:45])
print(g("/api/stats"))
