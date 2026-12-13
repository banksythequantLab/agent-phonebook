import subprocess, os
os.chdir(r"D:\agent-phonebook")
T = "\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_011e1en68pd42HwgxNYU8NSt\n"
for f in ("tools/shot_badge.png", "tools/shot_badge_red.png", "tools/badge_lex.svg"):
    if os.path.exists(f): os.remove(f)
def run(*a):
    r = subprocess.run(a, capture_output=True, text=True); print(" ".join(a[:2]), r.returncode, (r.stdout + r.stderr).strip()[-200:])
run("git", "add", "src/worker.js", "public/app.js", "wrangler.jsonc", "tools/patch_badge.py", "tools/patch_badge_route.py", "tools/shot_badge.py", "tools/commit_badge.py", "tools/read_tail.py", "tools/commit_msgs.py")
run("git", "commit", "-m", "Scorecard badge: /badge/{id}.svg (answering, 30-day uptime, confirmed connections; cached 15 min) and a copy-paste box on every profile" + T)
run("git", "push")
run("git", "status", "--short")
