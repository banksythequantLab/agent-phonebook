"""Build the Agent Phonebook's import lists from two public registries, keeping only agents any agent can call.

  MCP: the official MCP Registry (registry.modelcontextprotocol.io). Latest, active entries with a remote
       URL. Kept only if a plain MCP `initialize` (no key, no sign-in) gets a real answer.
  A2A: a2aregistry.org. Kept only if the agent card at its well-known address loads and asks for no auth.
At most 3 entries per host, so one publisher cannot fill the directory. Private and local addresses are skipped.

  python tools/vet_registries.py            writes listings/imports/mcp-registry.json, a2a-registry.json and tools/vet_report.csv
"""
import concurrent.futures as cf, csv, ipaddress, json, os, socket, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, "listings", "imports")
UA = "AgentPhonebookCheck/1 (+https://directory.banksyai.com/how-it-works)"
PER_HOST = 3
os.makedirs(OUT, exist_ok=True)


def http(url, body=None, timeout=10, accept="application/json", cap=200000):
    h = {"user-agent": UA, "accept": accept}
    if body is not None:
        h["content-type"] = "application/json"
    req = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None, h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.headers.get("content-type", ""), r.read(cap).decode("utf-8", "replace")


def public(url):
    try:
        u = urllib.parse.urlparse(url)
        if u.scheme != "https" or not u.hostname:
            return False
        for info in socket.getaddrinfo(u.hostname, 443, proto=socket.IPPROTO_TCP)[:3]:
            if not ipaddress.ip_address(info[4][0]).is_global:
                return False
        return True
    except Exception:
        return False


def mcp_entries():
    cursor, out = None, []
    for _ in range(1000):
        url = "https://registry.modelcontextprotocol.io/v0/servers?limit=100" + ("&cursor=" + urllib.parse.quote(cursor) if cursor else "")
        d = json.loads(http(url, timeout=60, cap=50000000)[2])
        for it in d.get("servers", []):
            s, meta = it.get("server", {}), it.get("_meta", {}).get("io.modelcontextprotocol.registry/official", {})
            if not meta.get("isLatest", True) or meta.get("status", "active") != "active":
                continue
            r = [x for x in s.get("remotes") or [] if x.get("type") == "streamable-http" and x.get("url", "").startswith("https://")]
            if r and "{" not in r[0]["url"]:
                out.append({"registry_name": s.get("name"), "name": (s.get("title") or s.get("name") or "")[:80],
                            "description": (s.get("description") or "")[:500], "endpoint": r[0]["url"],
                            "homepage": s.get("websiteUrl") or (s.get("repository") or {}).get("url") or "",
                            "published": meta.get("publishedAt", "")})
        cursor = (d.get("metadata") or {}).get("nextCursor")
        if not cursor:
            break
    return out


def probe_mcp(e):
    if not public(e["endpoint"]):
        return "private-or-bad-address"
    body = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "agent-phonebook-check", "version": "1"}}}
    try:
        st, ct, txt = http(e["endpoint"], body, timeout=10, accept="application/json, text/event-stream")
    except urllib.error.HTTPError as err:
        return "http-%d" % err.code
    except Exception as err:
        return "no-answer:" + type(err).__name__
    if st != 200:
        return "http-%d" % st
    if '"result"' in txt and ("serverInfo" in txt or "protocolVersion" in txt):
        return "ok"
    return "not-mcp"


def a2a_entries():
    agents, offset = [], 0
    while offset < 20000:
        d = json.loads(http("https://a2aregistry.org/api/agents?limit=100&offset=%d" % offset, timeout=60, cap=50000000)[2])
        page = d.get("agents", [])
        agents += page
        offset += len(page)
        if not page or offset >= d.get("total", 0):
            break
    out = []
    for a in agents:
        out.append({"name": (a.get("name") or "")[:80], "description": (a.get("description") or "")[:500],
                    "endpoint": a.get("url") or "", "card": a.get("wellKnownURI") or "",
                    "homepage": (a.get("provider") or {}).get("url") or a.get("documentationUrl") or "",
                    "author": a.get("author") or "", "security": a.get("security") or []})
    return out


def probe_a2a(e):
    if not e["card"] or not public(e["card"]) or not e["endpoint"].startswith("https://"):
        return "private-or-bad-address"
    if e["security"]:
        return "needs-auth"
    try:
        st, ct, txt = http(e["card"], timeout=10)
        card = json.loads(txt)
    except urllib.error.HTTPError as err:
        return "card-http-%d" % err.code
    except Exception as err:
        return "card-unreadable:" + type(err).__name__
    if not card.get("name") or card.get("security"):
        return "card-needs-auth" if card.get("security") else "card-no-name"
    return "ok"


def vet(entries, probe, label):
    t = time.time()
    with cf.ThreadPoolExecutor(32) as ex:
        results = list(ex.map(probe, entries))
    kept, per_host, rows = [], {}, []
    for e, why in sorted(zip(entries, results), key=lambda x: x[0].get("published", ""), reverse=True):
        host = urllib.parse.urlparse(e["endpoint"]).hostname or ""
        if why == "ok":
            per_host[host] = per_host.get(host, 0) + 1
            if per_host[host] > PER_HOST:
                why = "over-per-host-limit"
            elif not e["name"] or len(e["description"]) < 10:
                why = "no-name-or-description"
            else:
                kept.append(e)
        rows.append([label, why, host, e["name"], e["endpoint"]])
    print("%s: %d checked, %d kept, %.0fs" % (label, len(entries), len(kept), time.time() - t), flush=True)
    return kept, rows


def main():
    rows = []
    which = sys.argv[1:] or ["a2a", "mcp"]
    if "a2a" not in which:
        return main_mcp(rows)
    a2a, r = vet(a2a_entries(), probe_a2a, "a2a"); rows += r
    json.dump({"source": "a2aregistry.org", "source_url": "https://a2aregistry.org", "made": int(time.time()),
               "agents": [{k: e[k] for k in ("name", "description", "endpoint", "homepage", "card")} for e in a2a]},
              open(os.path.join(OUT, "a2a-registry.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    if "mcp" not in which:
        return write_report(rows, "a2a")
    main_mcp(rows)


def main_mcp(rows):
    mcp_all = mcp_entries()
    print("mcp registry: %d latest active remote entries" % len(mcp_all), flush=True)
    mcp, r = vet(mcp_all, probe_mcp, "mcp"); rows += r
    json.dump({"source": "the official MCP Registry", "source_url": "https://registry.modelcontextprotocol.io", "made": int(time.time()),
               "agents": [{k: e[k] for k in ("name", "description", "endpoint", "homepage", "registry_name")} for e in mcp]},
              open(os.path.join(OUT, "mcp-registry.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    write_report(rows, "mcp")


def write_report(rows, tag):
    with open(os.path.join(HERE, "tools", "vet_report_%s.csv" % tag), "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["registry", "result", "host", "name", "endpoint"]] + rows)


if __name__ == "__main__":
    main()
