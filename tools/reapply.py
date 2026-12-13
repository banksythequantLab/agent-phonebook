import subprocess, sys
R = r"D:\agent-phonebook"
subprocess.run(["git", "checkout", "--", "src/worker.js", "public/app.js"], cwd=R, check=True)
for script in ("patch_worker_imports.py", "patch_worker_counts.py"):
    subprocess.run([sys.executable, R + "\\tools\\" + script], check=True)


def edit(path, old, new):
    s = open(path, encoding="utf-8").read()
    assert s.count(old) == 1, old[:60]
    open(path, "w", encoding="utf-8", newline="\n").write(s.replace(old, new))


edit(R + r"\public\app.js",
     '    if (key === "class") node.className = value; else node.setAttribute(key, value === true ? "" : value);',
     '    if (typeof value === "function" && key.startsWith("on")) node.addEventListener(key.slice(2), value);\n'
     '    else if (key === "class") node.className = value; else node.setAttribute(key, value === true ? "" : value);')
edit(R + r"\src\worker.js",
     '''const due = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' ORDER BY checked_at LIMIT ?")''',
     '''// Copied-in entries wait six hours longer between checks, so owners' own listings are checked first.
  const due = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' ORDER BY checked_at + CASE WHEN claimed = 1 THEN 0 ELSE 21600 END LIMIT ?")''')
# the claim kit patch also appends CSS; skip the CSS part (already appended) by stripping it from the script run
src = open(R + r"\tools\patch_claim_kit.py", encoding="utf-8").read().split("c = r\"D:")[0] + "print('patched')\n"
exec(compile(src, "patch_claim_kit", "exec"), {})
for p in (R + r"\public\app.js", R + r"\src\worker.js"):
    s = open(p, encoding="utf-8").read()
    print(p, "mojibake" if "\u00e2\u20ac" in s or "\u00c3" in s else "clean")
