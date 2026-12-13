p = r"D:\agent-phonebook\tools\load_imports.py"
s = open(p, encoding="utf-8").read()


def rep(old, new):
    global s
    assert s.count(old) == 1, old[:70]
    s = s.replace(old, new)


rep('''  python tools/load_imports.py --apply    also runs it against the remote database
"""''', '''  python tools/load_imports.py --apply    also runs it against the remote database
  python tools/load_imports.py --new-only --max 4500 --apply
                                          staged load for the free plan (about 100,000 row writes a day): only entries
                                          not yet in the directory, best first (a homepage, a real description), at most
                                          --max a run; nothing is updated or delisted in this mode
"""''')
rep('''def main(apply):''', '''def main(apply, new_only=False, cap=None):''')
rep('''        looks, doms, n, why = collections.Counter(), collections.Counter(), 0, collections.Counter()''',
    '''        looks, doms, n, why = collections.Counter(), collections.Counter(), 0, collections.Counter()
        agents = f["agents"]
        if new_only:   # best first: a homepage and a description of some length
            agents = sorted(agents, key=lambda a: (not str(a.get("homepage") or "").startswith("https://"), len(a.get("description") or "") < 40))''')
rep('''        for a in f["agents"]:''', '''        for a in agents:''')
rep('''            if ep in known and known[ep] != source:
                why["already listed from elsewhere"] += 1; continue''', '''            if ep in known and known[ep] != source:
                why["already listed from elsewhere"] += 1; continue
            if new_only and ep in known:
                why["already loaded"] += 1; continue
            if new_only and cap is not None and n >= cap:
                why["left for a later run"] += 1; continue''')
rep('''            sql.append("UPDATE agents SET name = %s''', '''            if not new_only:
              sql.append("UPDATE agents SET name = %s''')
rep('''        sql.append("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND source = %s''',
    '''        if not new_only:
          sql.append("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND source = %s''')
rep('''    main("--apply" in sys.argv)''', '''    cap = int(sys.argv[sys.argv.index("--max") + 1]) if "--max" in sys.argv else None
    main("--apply" in sys.argv, "--new-only" in sys.argv, cap)''')
open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
