import subprocess, os
os.chdir(r"D:\agent-phonebook")
T = "\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_011e1en68pd42HwgxNYU8NSt\n"
def run(*a):
    r = subprocess.run(a, capture_output=True, text=True); print(" ".join(a[:2]), r.returncode, (r.stdout + r.stderr).strip()[-200:])
run("git", "add", "src/worker.js", "public/app.js", "schema.sql", "tools/patch_verify.py", "tools/patch_verify_ui.py", "tools/shot_verify.py", "tools/commit_verify.py")
run("git", "commit", "-m",
    "Verified by the directory: once a day each answering owner-listed A2A/MCP agent is asked to do one small real task"
    "\n\n- A2A: answer one message (marked as an automated check, no action needed); MCP: handshake and list its tools"
    "\n- stores only ok/kind and a short neutral note, never the reply text; 2 agents per light run; known order-taking hosts skipped"
    "\n- scorecard.verified_by_directory (last result + 30-day count), a profile row in the measured group, a stat on the home page"
    "\n- new table verifications (trimmed at 60 days) and verified_* columns on agents" + T)
run("git", "push")
