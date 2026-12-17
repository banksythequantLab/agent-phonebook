// Run verifyAgent on the agents whose card url is the site root, with a fake D1. Read-only for the directory.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8") + "\nexport { verifyAgent as __verifyAgent };\n";
const tmp = new URL("./_verify_tmp2.mjs", import.meta.url);
writeFileSync(tmp, src);
const { __verifyAgent } = await import(tmp.href);
const fakeDB = { prepare: () => ({ bind: () => ({}) }), batch: async () => [] };
const C = "its host's A2A agent card (/.well-known/agent-card.json)", O = "its host's A2A agent card (/.well-known/agent.json)";
const agents = [
  ["agentschat.app", C], ["buymacbook.co", C], ["argcli.ar", C], ["ogforge.kzproduction.com", O],
  ["domainintelligence.mooninc.ai", O], ["affine.earth", C], ["shopdataapi.com", C], ["x402.charliemorrison.dev", C],
];
for (const [host, source] of agents) {
  const r = await __verifyAgent({ DB: fakeDB }, { id: host, protocol: "a2a", endpoint: `https://${host}/`, host, source });
  console.log(`${r.ok ? "OK  " : "FAIL"} ${host}: ${r.note}`);
}
const c = await __verifyAgent({ DB: fakeDB }, { id: "veyora", protocol: "a2a", endpoint: "https://veyora-a2a.icoralisa.workers.dev/", host: "veyora-a2a.icoralisa.workers.dev", source: C });
console.log(`${c.ok ? "OK  " : "FAIL"} control veyora: ${c.note}`);
unlinkSync(tmp);
