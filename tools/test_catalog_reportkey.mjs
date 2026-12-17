// readStandardFiles with a fake fetch: a catalog with report_key_sha256 yields reportKey; without it, null; a card-only host, null.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
const tmp = new URL("./_rsf_tmp.mjs", import.meta.url);
writeFileSync(tmp, readFileSync(new URL("../src/worker.js", import.meta.url), "utf8") + "\nexport { readStandardFiles as __rsf };\n");
const { __rsf } = await import(tmp.href);
const KEY = "a".repeat(64);
const card = { name: "Test Agent", description: "A test agent for the phonebook catalog path.", url: "https://example-host.test/a2a", skills: [] };
const docs = {};
globalThis.fetch = async (url) => {
  const body = docs[String(url)];
  const r = body ? new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }) : new Response("no", { status: 404 });
  Object.defineProperty(r, "url", { value: String(url) });   // a real fetch sets the final URL
  return r;
};
const catalog = (extra) => ({ specVersion: "0.9", entries: [{ identifier: "t", type: "application/a2a-agent-card+json", data: card }], ...extra });
for (const [label, setup, want] of [
  ["catalog with key", () => { docs["https://example-host.test/.well-known/ai-catalog.json"] = catalog({ report_key_sha256: KEY }); }, KEY],
  ["catalog bad key", () => { docs["https://example-host.test/.well-known/ai-catalog.json"] = catalog({ report_key_sha256: "xyz" }); }, null],
  ["catalog no key", () => { docs["https://example-host.test/.well-known/ai-catalog.json"] = catalog({}); }, null],
  ["card only", () => { delete docs["https://example-host.test/.well-known/ai-catalog.json"]; docs["https://example-host.test/.well-known/agent-card.json"] = card; }, null],
]) {
  setup();
  const r = await __rsf("example-host.test");
  console.log(`${r.ok && r.reportKey === want ? "PASS" : "FAIL"} ${label}: ok=${r.ok} reportKey=${r.reportKey ? r.reportKey.slice(0, 6) + "..." : r.reportKey} ${r.ok ? "" : r.reason}`);
}
unlinkSync(tmp);
