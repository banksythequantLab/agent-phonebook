// Run the worker's verifyAgent against live endpoints with a fake D1 that only records. Read-only for the directory.
import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8") + "\nexport { verifyAgent as __verifyAgent };\n";
const tmp = new URL("./_verify_tmp.mjs", import.meta.url);
writeFileSync(tmp, src);
const { __verifyAgent } = await import(tmp.href);
const fakeDB = { prepare: () => ({ bind: () => ({}) }), batch: async () => [] };
const agents = [
  ["astro (1.0 {message} wrap)", "a2a", "https://astro-agent.dev/a2a"],
  ["engineeringleaders ({task} wrap)", "a2a", "https://www.engineeringleaders.io/a2a/v1"],
  ["ruzora (A2A 1.0 only)", "a2a", "https://mcp.ruzora.com/a2a"],
  ["beacon (A2A 1.0 only)", "a2a", "https://beacon.airtimehouse.com/a2a?via=agent-card"],
  ["modelmarket (1.0, header)", "a2a", "https://modelmarket.dev/a2a"],
  ["alariyo (100-char cap)", "a2a", "https://alariyo.com/a2a"],
  ["botquests (/mcp)", "a2a", "https://botquests.tech/mcp"],
  ["meltdownguide (/mcp)", "a2a", "https://meltdownguide.com/api/mcp"],
  ["booqer (/mcp)", "a2a", "https://booqer.ai/mcp"],
  ["nabras (/mcp)", "a2a", "https://www.nabras.app/api/mcp"],
  ["radialswitchboard (/mcp)", "a2a", "https://radialswitchboard.com/mcp"],
  ["openpaddock (/mcp)", "a2a", "https://mcp.openpaddock.ai/mcp"],
  ["control: veyora (0.3)", "a2a", "https://veyora-a2a.icoralisa.workers.dev/"],
  ["control: our hub", "a2a", "https://agents.banksyai.com/a2a"],
  ["control: agentvalley mcp", "mcp", "https://agentvalley.dev/mcp"],
];
for (const [name, protocol, endpoint] of agents) {
  const r = await __verifyAgent({ DB: fakeDB }, { id: name, protocol, endpoint });
  console.log(`${r.ok ? "OK  " : "FAIL"} ${name}: ${r.note}`);
}
