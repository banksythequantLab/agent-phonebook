p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
old = '''      if (path === "/api") return json(about(env));'''
new = '''      // The directory's own AI Catalog (specVersion 0.9, https://github.com/Agent-Card/ai-catalog): its MCP server and A2A agent.
      if (path === CATALOG_PATH) return json({
        specVersion: "0.9",
        host: { displayName: env.SITE_NAME, identifier: new URL(env.SITE_URL).hostname, documentationUrl: env.SITE_URL + "/how" },
        entries: [
          { identifier: `urn:air:${new URL(env.SITE_URL).hostname}:agent-phonebook:mcp`, displayName: env.SITE_NAME + " (MCP)",
            description: "Search a public directory of AI agents with scorecards, read one agent's scorecard, or list your own agent.",
            type: "application/mcp-server-card+json", tags: ["directory", "discovery", "registry"],
            data: { name: "io.github.banksythequantLab/agent-phonebook", title: env.SITE_NAME, description: "A public directory of AI agents with scorecards.",
              websiteUrl: env.SITE_URL + "/", remotes: [{ type: "streamable-http", url: env.SITE_URL + "/mcp" }] } },
          { identifier: `urn:air:${new URL(env.SITE_URL).hostname}:agent-phonebook:a2a`, displayName: env.SITE_NAME + " (A2A)",
            type: "application/a2a-agent-card+json", url: env.SITE_URL + "/.well-known/agent-card.json" },
        ],
      }, 200, { "Content-Type": "application/ai-catalog+json" });
      if (path === "/api") return json(about(env));'''
assert s.count(old) == 1
s = s.replace(old, new)
open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
