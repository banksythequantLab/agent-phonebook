p = r"D:\agent-phonebook\wrangler.jsonc"
s = open(p, encoding="utf-8").read()
old = '"run_worker_first": ["/api", "/api/*", "/mcp", "/mcp/*", "/a2a", "/.well-known/*"]'
assert s.count(old) == 1
s = s.replace(old, '"run_worker_first": ["/api", "/api/*", "/mcp", "/mcp/*", "/a2a", "/.well-known/*", "/badge/*"]')
s = s.replace("  // Every 30 minutes: check the listings that have gone longest without a check.",
              "  // Every 5 minutes: check the listings that have gone longest without a check (refreshes and cleanup at :00 and :30).")
open(p, "w", encoding="utf-8").write(s)
print("ok")
