"""Verified agents: rank them above other owner listings, add a verified=1 filter (REST, MCP, A2A), show 'verified' on the badge."""
import pathlib
p = pathlib.Path(r"D:\agent-phonebook\src\worker.js")
s = p.read_text(encoding="utf-8")

def rep(old, new, count=1):
    global s
    assert s.count(old) == count, (old[:80], s.count(old))
    s = s.replace(old, new)

# 1. helper next to searchAgents
rep("async function searchAgents(env, params) {\n",
    "/** True when the directory's own check found this agent doing real work within the last two days. */\n"
    "function isVerified(agent) {\n"
    "  const v = agent && agent.scorecard && agent.scorecard.verified_by_directory;\n"
    "  return !!(v && v.ok && Date.parse(v.last_at) >= Date.now() - 2 * VERIFY_EVERY_S * 1000);\n"
    "}\n\n"
    "async function searchAgents(env, params) {\n")

# 2. verified filter in SQL (makes the query a filtered one, so it scans past the first page)
rep("  if (tag) { where.push(\"lower(tags) LIKE ?\"); binds.push(`%\"${tag.replace(/[%_\"]/g, \"\")}\"%`); }\n",
    "  if (tag) { where.push(\"lower(tags) LIKE ?\"); binds.push(`%\"${tag.replace(/[%_\"]/g, \"\")}\"%`); }\n"
    "  // verified=1: only agents the directory itself saw doing real work in the last two days.\n"
    "  if (params.verified === true || params.verified === \"1\" || params.verified === \"true\") { where.push(\"verified_ok = 1 AND verified_at >= ?\"); binds.push(now() - 2 * VERIFY_EVERY_S); }\n")

# 3. ranking: verified right after owner listings
rep("  // Owners' own listings first, then reachable agents, then by confirmed connections, then by uptime. Nothing here can be bought.\n"
    "  agents.sort((a, b) => (b.claimed === true) - (a.claimed === true)\n",
    "  // Owners' own listings first, then agents the directory verified doing real work, then reachable agents, then by\n"
    "  // confirmed connections, then by uptime. Nothing here can be bought.\n"
    "  agents.sort((a, b) => (b.claimed === true) - (a.claimed === true)\n"
    "    || isVerified(b) - isVerified(a)\n")

# 4. MCP tool schema
rep("tag: { type: \"string\" }, limit: { type: \"integer\", minimum: 1, maximum: 200 } } } },",
    "tag: { type: \"string\" }, verified: { type: \"boolean\", description: \"Only agents the directory itself saw doing real work in the last two days.\" }, limit: { type: \"integer\", minimum: 1, maximum: 200 } } } },")

# 5. A2A: the word 'verified' becomes the filter
rep("  const words = [...new Set(asked.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !A2A_SKIP.has(w)))].slice(0, 8);\n"
    "  let reply, data;\n"
    "  if (!words.length) {\n",
    "  let words = [...new Set(asked.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !A2A_SKIP.has(w)))].slice(0, 8);\n"
    "  // The word \"verified\" asks for agents the directory saw doing real work, rather than a word to match.\n"
    "  const onlyVerified = words.includes(\"verified\");\n"
    "  words = words.filter((w) => w !== \"verified\");\n"
    "  let reply, data;\n"
    "  if (!words.length && !onlyVerified) {\n")
rep("    const all = (await searchAgents(env, { limit: 200 })).agents;\n"
    "    const scored = all.map((agent) => {\n",
    "    const all = (await searchAgents(env, { limit: 200, verified: onlyVerified })).agents;\n"
    "    const scored = !words.length ? all.slice(0, 10) : all.map((agent) => {\n")
rep("| confirmed connections: ${a.scorecard.connections.confirmed} | ${a.profile}`",
    "| verified: ${isVerified(a) ? \"yes\" : \"no\"} | confirmed connections: ${a.scorecard.connections.confirmed} | ${a.profile}`")

# 6. badge
rep("  const parts = [s.reachable_now === true ? \"answering\" : s.reachable_now === false ? \"not answering\" : \"not checked yet\"];\n",
    "  const parts = [s.reachable_now === true ? \"answering\" : s.reachable_now === false ? \"not answering\" : \"not checked yet\"];\n"
    "  if (isVerified(out.agent)) parts.unshift(\"verified\");\n")

p.write_text(s, encoding="utf-8")
print("patched")
