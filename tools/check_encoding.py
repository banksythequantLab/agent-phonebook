import sys, urllib.request
files = [r"D:\agentcoin\_publish\agent-coin\lexdesk\lexdesk.py", r"D:\agentic-web\devpost\video_clone\lines.json",
         r"D:\agentic-web\devpost\video_clone\capture.py", r"D:\agent-phonebook\tools\vet_registries.py",
         r"D:\agent-phonebook\tools\load_imports.py", r"D:\agent-phonebook\public\app.js", r"D:\agent-phonebook\src\worker.js"]
bad = lambda s: "\u00e2\u20ac" in s or "\u00c2\u00a7" in s or "\u00c3\u00a9" in s
for p in files:
    s = open(p, encoding="utf-8", errors="replace").read()
    print(p.split("\\")[-1], "MOJIBAKE" if bad(s) else "clean")
live = urllib.request.urlopen(urllib.request.Request("https://directory.banksyai.com/app.js?x=%s" % sys.argv[-1], headers={"user-agent": "check"})).read().decode("utf-8")
print("live app.js", "MOJIBAKE" if bad(live) else "clean", "has claim kit" if "fileMaker" in live else "old")
