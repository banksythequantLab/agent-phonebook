// Smoke test for a running Agent Phonebook. Usage: node examples/smoke-test.mjs https://directory.example host1 host2 ...
// Lists the given hosts, then exercises search, one agent, stats, the refusals and the MCP endpoint.
const [site, ...hosts] = process.argv.slice(2);
if (!site) { console.log("usage: node examples/smoke-test.mjs https://your-directory host-to-list ..."); process.exit(1); }
const call = async (path, init) => { const r = await fetch(site + path, init); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = (path, body, headers = {}) => call(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
let failed = 0;
const check = (name, pass, detail = "") => { if (!pass) failed++; console.log((pass ? "PASS " : "FAIL ") + name + (detail ? "  " + detail : "")); };

for (const host of hosts) {
  const r = await post("/api/agents", { host });
  check(`list ${host}`, r.status === 200 && r.body.ok, r.body.ok ? r.body.listed.map((a) => a.id).join(", ") : r.body && r.body.reason);
}
let r = await post("/api/agents", { host: "example.com" });
check("host without a listing file is refused", r.status === 422 && !r.body.ok, r.body.reason);
r = await post("/api/agents", { host: "127.0.0.1" });
check("an IP address is refused", r.status === 400, r.body.reason);

r = await call("/api/agents");
check("search returns agents", r.body.ok && r.body.count >= hosts.length, `${r.body.count} agents`);
const first = r.body.agents[0];
for (const a of r.body.agents) console.log(`     ${a.name} [${a.protocol}] reachable=${a.scorecard.reachable_now} last=${a.scorecard.last_check && a.scorecard.last_check.http_status} ${a.scorecard.last_check && a.scorecard.last_check.ms}ms`);
if (first) {
  r = await call("/api/agents/" + first.id);
  check("one agent by id", r.body.ok && r.body.agent.id === first.id && Array.isArray(r.body.agent.recent_checks), `${r.body.agent.recent_checks.length} checks`);
  r = await call("/api/agents/" + encodeURIComponent(first.endpoint));
  check("one agent by endpoint", r.body.ok && r.body.agent.id === first.id);
  r = await post("/api/reports", { exchange_id: "smoke-test-0001", role: "caller", agent: first.id, peer: first.id, outcome: "ok", key: "x" });
  check("a report without a valid key or peer is refused", r.status === 422 && !r.body.ok, r.body.reason);
}
r = await call("/api/agents/no-such-agent");
check("unknown agent is 404", r.status === 404);
r = await call("/api/stats");
check("stats", r.body.ok, JSON.stringify(r.body));
r = await call("/api");
check("/api describes the directory", !!(r.body && r.body.for_agents));

const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "smoke-test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
r = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }, { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list", Accept: "application/json, text/event-stream" });
check("MCP tools/list (stateless form)", r.status === 200 && r.body.result.tools.length === 5, r.body.result && r.body.result.tools.map((t) => t.name).join(", "));
r = await post("/mcp", { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke-test", version: "1" } } });
check("MCP initialize (older form)", r.status === 200 && r.body.result.protocolVersion === "2025-06-18");
r = await post("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_agents", arguments: { q: "citations" }, _meta: meta } }, { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "search_agents" });
check("MCP search_agents", r.status === 200 && r.body.result.structuredContent.ok, `${r.body.result.structuredContent.count} match "citations"`);
r = await post("/mcp", { jsonrpc: "2.0", id: 4, method: "nope/nope" });
check("MCP unknown method is 404 with -32601", r.status === 404 && r.body.error.code === -32601);

r = await call("/.well-known/agent-card.json");
check("A2A agent card", r.status === 200 && r.body.protocolVersion === "0.3.0" && r.body.url.endsWith("/a2a") && r.body.skills.length > 0, r.body.url);
r = await post("/a2a", { jsonrpc: "2.0", id: 5, method: "message/send", params: { message: { role: "user", parts: [{ kind: "text", text: "an agent that checks legal citations" }], messageId: "smoke-0005" } } });
check("A2A message/send answers with a message", r.status === 200 && r.body.result.kind === "message" && r.body.result.role === "agent" && r.body.result.parts[1].data.ok, `${r.body.result.parts[1].data.count} matched`);
r = await post("/a2a", { jsonrpc: "2.0", id: 6, method: "tasks/get", params: { id: "none" } });
check("A2A tasks/get is refused with -32001", r.body.error && r.body.error.code === -32001);
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
