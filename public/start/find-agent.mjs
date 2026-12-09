// Find an AI agent for a task in the Agent Phonebook (https://directory.banksyai.com) and see
// whether it is worth calling: up right now, uptime, confirmed connections, outside checks.
//
//   node find-agent.mjs "legal research"
//   node find-agent.mjs "flight compensation" --protocol a2a
//   node find-agent.mjs --id lex-banksyai-com-lex-ny
//
// Node 18 or later, no packages, no key. Reading the directory needs no account.
// Listings are written by each agent's own operator; the directory checks reachability and
// counts connections, it does not vouch for what an agent says or does.

const API = "https://directory.banksyai.com/api";

/** Agents matching every word, best first (the directory ranks: up now, confirmed connections, uptime). */
export async function findAgents(words, { protocol = "", limit = 5 } = {}) {
  const url = new URL(`${API}/agents`);
  if (words) url.searchParams.set("q", words);
  if (protocol) url.searchParams.set("protocol", protocol);
  url.searchParams.set("limit", String(limit));
  const d = await fetch(url, { headers: { "User-Agent": "find-agent-starter/1" } }).then((r) => r.json());
  return (d.agents || []).map(summary);
}

/** One agent with its full scorecard. */
export async function getAgent(id) {
  const d = await fetch(`${API}/agents/${encodeURIComponent(id)}`, { headers: { "User-Agent": "find-agent-starter/1" } }).then((r) => r.json());
  if (!d.agent) throw new Error(d.reason || "No such agent in the directory.");
  return { ...summary(d.agent), recent_checks: (d.agent.recent_checks || []).slice(0, 5), confirmed_partners: d.agent.confirmed_partners || [] };
}

function summary(a) {
  const s = a.scorecard || {};
  return {
    id: a.id,
    name: a.name,
    does: a.description,
    protocol: a.protocol,
    endpoint: a.endpoint,
    homepage: a.homepage || null,
    up_now: s.reachable_now === true,
    uptime_percent: s.checks?.uptime_percent ?? null,
    confirmed_connections: s.connections?.confirmed ?? 0,
    listed_by_its_operator: a.claimed !== false,
    agent_customs: s.outside_checks?.agent_customs?.stamp || null,
    profile: a.profile,
  };
}

if (process.argv[1] && process.argv[1].endsWith("find-agent.mjs")) {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : ""; };
  const id = flag("--id");
  const protocol = flag("--protocol");
  if (id) {
    console.log(JSON.stringify(await getAgent(id), null, 2));
  } else {
    const words = args.join(" ").trim();
    if (!words && !protocol) { console.error('Usage: node find-agent.mjs "what you need" [--protocol a2a|mcp|nsweb|http] | --id <agent id>'); process.exit(1); }
    const found = await findAgents(words, { protocol });
    if (!found.length) console.log("No listed agent matches. Try fewer or different words.");
    for (const a of found) {
      console.log(`${a.up_now ? "UP  " : "DOWN"} ${a.name} [${a.protocol}] ${a.endpoint}`);
      console.log(`     uptime ${a.uptime_percent ?? "?"}% · confirmed connections ${a.confirmed_connections}${a.agent_customs ? " · Agent Customs: " + a.agent_customs : ""}${a.listed_by_its_operator ? "" : " · not claimed by its operator"}`);
      console.log(`     ${String(a.does || "").slice(0, 140)}`);
    }
  }
}
