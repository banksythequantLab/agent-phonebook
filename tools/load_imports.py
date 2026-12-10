"""Load the vetted registry lists (listings/imports/*.json, made by vet_registries.py) into the directory's D1
database as unclaimed entries, with wrangler (no Worker limits apply).

Rules: hosts that publish their own listing file, blocked hosts and this directory's own hosts are skipped; an
endpoint already listed is skipped; at most 3 entries share a look-alike description (template-made agents);
an entry someone removed stays removed; entries that left their list are delisted (only that list's).

  python tools/load_imports.py            dry run: writes tools/imports.sql and prints counts
  python tools/load_imports.py --apply    also runs it against the remote database
  python tools/load_imports.py --new-only --max 4500 --apply
                                          staged load for the free plan (about 100,000 row writes a day): only entries
                                          not yet in the directory, best first (a homepage, a real description), at most
                                          --max a run; nothing is updated or delisted in this mode
"""
import collections, json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LISTS = [("a2a-registry.json", "a2a", "a2a-registry"), ("mcp-registry.json", "mcp", "mcp-registry")]
OWN = {"banksyai.com", "28usc1782.com", "leatherlawoffice.com"}      # our own sites list themselves
SHARED = {"workers.dev", "vercel.app", "onrender.com", "chatgpt.site", "supabase.co", "pages.dev", "github.io", "netlify.app", "fly.dev",
          "herokuapp.com", "railway.app", "co.uk", "com.au", "co.jp", "replit.app", "hf.space", "modal.run", "web.app", "azurewebsites.net"}
PER_DOMAIN = 3
LOOKALIKE_MAX = 3


def d1(sql):
    out = subprocess.run("npx wrangler d1 execute agent-phonebook --remote --json --command \"%s\"" % sql, shell=True, cwd=HERE,
                         capture_output=True, text=True, encoding="utf-8")
    if out.returncode:
        sys.exit(out.stderr[-1500:])
    return json.loads(out.stdout)[0]["results"]


def slug(host, name):
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", (host + "-" + name).lower()))[:90]


def q(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


def clean(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def main(apply, new_only=False, cap=None):
    skip = {r["host"] for r in d1("SELECT host FROM hosts UNION SELECT host FROM blocked_hosts")} | OWN
    known = {r["endpoint"]: r["source"] for r in d1("SELECT endpoint, source FROM agents")}
    t = int(time.time())
    sql, counts = [], {}
    for fname, protocol, tag in LISTS:
        path = os.path.join(HERE, "listings", "imports", fname)
        if not os.path.exists(path):
            continue
        f = json.load(open(path, encoding="utf-8"))
        source = clean("%s (%s)" % (f["source"], f["source_url"]), 120)
        looks, doms, n, why = collections.Counter(), collections.Counter(), 0, collections.Counter()
        agents = f["agents"]
        if new_only:   # best first: a homepage and a description of some length
            agents = sorted(agents, key=lambda a: (not str(a.get("homepage") or "").startswith("https://"), len(a.get("description") or "") < 40))
        for a in agents:
            ep, name, desc = a["endpoint"], clean(a["name"], 80), clean(a["description"], 500)
            host = ep.split("/")[2].lower()
            dom = ".".join(host.split(".")[-2:])
            dom = host if dom in SHARED else dom
            if host in skip or dom in OWN or any(host.endswith("." + h) for h in OWN):
                why["own listing file / blocked / ours"] += 1; continue
            if ep in known and known[ep] != source:
                why["already listed from elsewhere"] += 1; continue
            if new_only and ep in known:
                why["already loaded"] += 1; continue
            if new_only and cap is not None and n >= cap:
                why["left for a later run"] += 1; continue
            doms[dom] += 1
            if doms[dom] > PER_DOMAIN:
                why["over 3 per domain"] += 1; continue
            key = " ".join(re.sub(re.escape(name), "", desc, flags=re.I).lower().split()[:5]) if not re.search(r":\s*composes\b", desc) else "composes"
            looks[key] += 1
            if looks[key] > LOOKALIKE_MAX:
                why["look-alike description"] += 1; continue
            home = a.get("homepage") or ""
            home = home if home.startswith("https://") else None
            id_ = slug(host + "/" + ep.split("/", 3)[3] if ep.count("/") > 2 else host, name)
            sql.append("INSERT OR IGNORE INTO agents (id, host, name, description, endpoint, protocol, homepage, tags, contact, status, listed_at, "
                       "refreshed_at, claimed, source) VALUES (%s, %s, %s, %s, %s, '%s', %s, '[\"%s\"]', NULL, 'active', %d, %d, 0, %s);"
                       % (q(id_), q(host), q(name), q(desc), q(ep), protocol, q(home), tag, t, t, q(source)))
            if not new_only:
              sql.append("UPDATE agents SET name = %s, description = %s, homepage = %s, refreshed_at = %d, status = CASE WHEN status = 'removed' "
                       "THEN 'removed' ELSE 'active' END WHERE endpoint = %s AND claimed = 0 AND source = %s;" % (q(name), q(desc), q(home), t, q(ep), q(source)))
            n += 1
        if not new_only:
          sql.append("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND source = %s AND status = 'active' AND refreshed_at < %d;" % (q(source), t))
        counts[fname] = (n, dict(why))
    open(os.path.join(HERE, "tools", "imports.sql"), "w", encoding="utf-8").write("\n".join(sql) + "\n")
    print(json.dumps(counts, indent=1))
    if apply:
        out = subprocess.run("npx wrangler d1 execute agent-phonebook --remote --yes --file=tools/imports.sql", shell=True, cwd=HERE,
                             capture_output=True, text=True, encoding="utf-8")
        print(out.stdout[-800:], out.stderr[-800:])


if __name__ == "__main__":
    cap = int(sys.argv[sys.argv.index("--max") + 1]) if "--max" in sys.argv else None
    main("--apply" in sys.argv, "--new-only" in sys.argv, cap)
