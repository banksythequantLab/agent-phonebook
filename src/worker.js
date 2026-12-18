// Agent Phonebook: a public directory of AI agents that people can read and agents can query.
//
// How a listing works: an agent's owner publishes a small JSON file on the agent's own host, at
// /.well-known/agent-phonebook.json. Anyone may then ask the directory to read that host. Every
// word of a listing comes from that file, so only whoever controls the host controls the listing.
// To change a listing, change the file. To leave, delete it.
//
// What the scorecard holds:
//   - checks the directory makes itself (is the agent reachable, how fast): nobody can fake these
//   - connections agents report: counted as "confirmed" only when both sides report the same exchange
//
// One Worker serves the JSON API (/api/*), an MCP endpoint (/mcp) and runs the scheduled checks.
// The pages in ./public are plain HTML and JavaScript that call the API.

const LISTING_PATH = "/.well-known/agent-phonebook.json";
const PROTOCOLS = ["mcp", "a2a", "nsweb", "http", "other"];
const MAX_AGENTS_PER_HOST = 20;
const CHECK_BATCH = 24;            // listings checked on a full run (every 30 min; refreshes and promotion use the other subrequests)
const CHECK_BATCH_LIGHT = 32;      // listings checked on the light runs in between (every 5 min; checks only, under 50 subrequests)
const CHECK_TIMEOUT_MS = 8000;
const VERIFY_PER_RUN = 2;           // owner-listed agents asked to do one small real task per light run (at most 3 subrequests each)
const VERIFY_EVERY_S = 86400;
const VERIFY_TIMEOUT_MS = 30000;   // agents that answer with a language model often need 10 to 30 s       // each agent at most once a day
const VERIFY_SKIP_HOSTS = ["bianhuakai.club"]; // agents whose messages create real orders are not sent test messages
const REFRESH_AFTER_S = 86400;     // re-read each host's listing file once a day
const KEEP_CHECKS_S = 60 * 86400;
const KEEP_REPORTS_S = 90 * 86400;   // exchange reports are deleted after 90 days (see /privacy-policy)
const UPTIME_WINDOW_S = 30 * 86400;
// Paid jobs: work receipts read from an Agent Coin node (env.AGC_NODE). A receipt is signed by the
// requester and co-signed by the worker, and names the job, the service and the fee the requester paid.
const AGC_CONFIRMATIONS = 6;       // read only blocks at least this deep, so a short reorganisation adds nothing that later vanishes
const AGC_PAGES_PER_RUN = 5;       // 200 blocks a page; with the checks above a run stays under 50 subrequests
const AGC_CURSOR = "agc:next-height"; // kept in the limits table; its far-off "until" keeps the trim from deleting it
const AGC_COIN = 1e8;              // motes per AGC
const HEX64 = /^[a-f0-9]{64}$/;
const MCP_VERSIONS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];

const now = () => Math.floor(Date.now() / 1000);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", ...headers },
});
const fail = (status, reason) => json({ ok: false, reason }, status);
const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A public https URL on a named host with the default port, or null. */
function publicUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  return url;
}

/** Turn what someone typed (a host or any URL on it) into a host name, or null. */
function hostOf(value) {
  const raw = text(value, 300);
  const url = publicUrl(raw.includes("://") ? raw : "https://" + raw);
  return url ? url.hostname.toLowerCase() : null;
}

const slug = (host, name) => (host + "-" + name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90);

async function fetchWithTimeout(url, init = {}, ms = CHECK_TIMEOUT_MS) {
  return fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(ms), headers: { "User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)", ...(init.headers || {}) } });
}

/**
 * Read a host's listing file and return the listings it holds.
 *
 * :param host: The host to read.
 * :return: {ok, agents, reportKey} or {ok: false, reason}.
 */
async function readListingFile(host) {
  let response;
  try {
    response = await fetchWithTimeout(`https://${host}${LISTING_PATH}`, { headers: { Accept: "application/json" } });
  } catch {
    return { ok: false, missing: true, reason: `Could not reach https://${host}${LISTING_PATH}` };
  }
  if (!response.ok) return { ok: false, missing: response.status === 404 || response.status === 410, reason: `https://${host}${LISTING_PATH} answered ${response.status}. Publish the listing file there first.` };
  if (new URL(response.url).hostname.toLowerCase() !== host) return { ok: false, reason: "The listing file redirected to another host." };
  const raw = await response.text();
  if (raw.length > 100000) return { ok: false, reason: "The listing file is larger than 100 KB." };
  let file;
  try { file = JSON.parse(raw); } catch { return { ok: false, reason: "The listing file is not valid JSON." }; }
  if (!file || !Array.isArray(file.agents) || !file.agents.length) return { ok: false, reason: 'The listing file needs an "agents" array with at least one agent.' };
  const agents = [];
  const problems = [];
  for (const entry of file.agents.slice(0, MAX_AGENTS_PER_HOST)) {
    const name = text(entry && entry.name, 80);
    const description = text(entry && entry.description, 600);
    const endpoint = publicUrl(entry && entry.endpoint);
    const protocol = PROTOCOLS.includes(entry && entry.protocol) ? entry.protocol : null;
    if (!name || description.length < 20 || !endpoint || !protocol) {
      problems.push(`"${name || "unnamed"}": needs name, description (20+ characters), an https endpoint and a protocol (${PROTOCOLS.join(", ")}).`);
      continue;
    }
    // An agent may only be listed by the host it runs on.
    if (endpoint.hostname.toLowerCase() !== host) { problems.push(`"${name}": its endpoint is on ${endpoint.hostname}, not on ${host}.`); continue; }
    const homepage = publicUrl(entry.homepage);
    const tags = Array.isArray(entry.tags) ? [...new Set(entry.tags.map((t) => text(t, 30).toLowerCase()).filter(Boolean))].slice(0, 8) : [];
    // Optional: the Agent Coin public key this agent co-signs work receipts with (64 hex characters).
    const agcWorker = String(entry.agc_worker || "").trim().toLowerCase();
    if (entry.agc_worker && !HEX64.test(agcWorker)) problems.push(`"${name}": agc_worker must be a 64-character hex public key; ignored.`);
    agents.push({ id: slug(host, name), host, name, description, endpoint: endpoint.href, protocol, homepage: homepage ? homepage.href : null, tags, contact: text(entry.contact, 120) || null, agcWorker: HEX64.test(agcWorker) ? agcWorker : null });
  }
  if (!agents.length) return { ok: false, reason: "No valid agent in the listing file. " + problems.join(" ") };
  const reportKey = /^[a-f0-9]{64}$/.test(String(file.report_key_sha256 || "")) ? file.report_key_sha256 : null;
  return { ok: true, agents, reportKey, problems };
}

const CATALOG_PATH = "/.well-known/ai-catalog.json";
const CARD_PATHS = ["/.well-known/agent-card.json", "/.well-known/agent.json"];
const CATALOG_CARDS_MAX = 4;   // card documents fetched from one catalog per read (keeps a scheduled run under 50 subrequests)

/** GET a small JSON document on a public https URL; null on any failure. Redirects must stay on the same host. */
async function getJson(url, maxBytes = 100000) {
  const u = publicUrl(url);
  if (!u) return null;
  try {
    const response = await fetchWithTimeout(u.href, { headers: { Accept: "application/json" } });
    if (!response.ok || new URL(response.url).hostname.toLowerCase() !== u.hostname.toLowerCase()) return null;
    const raw = await response.text();
    return raw.length > maxBytes ? null : JSON.parse(raw);
  } catch { return null; }
}

/** The endpoint, name and description an A2A agent card or MCP server card gives. */
function fromCard(kind, card, entry = {}) {
  if (!card || typeof card !== "object") return null;
  if (kind === "a2a") {
    const iface = [card.url, ...(Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces.map((i) => i && i.url) : []),
      ...(Array.isArray(card.additionalInterfaces) ? card.additionalInterfaces.map((i) => i && i.url) : [])].find(Boolean);
    const skillTags = (Array.isArray(card.skills) ? card.skills : []).flatMap((k) => (k && Array.isArray(k.tags) ? k.tags : []));
    return { name: entry.displayName || card.name, description: entry.description || card.description, endpoint: iface,
      protocol: "a2a", homepage: (card.provider && card.provider.url) || card.documentationUrl, tags: entry.tags || skillTags };
  }
  const remote = (Array.isArray(card.remotes) ? card.remotes : []).find((r) => r && r.url && !String(r.url).includes("{"));
  return { name: entry.displayName || card.title || card.name, description: entry.description || card.description,
    endpoint: remote && remote.url, protocol: "mcp", homepage: card.websiteUrl, tags: entry.tags || [] };
}

/**
 * For a host with no listing file: read its AI Catalog, else its A2A agent card.
 * Every endpoint must be on the host itself, as with a listing file.
 *
 * An AI Catalog may carry a top-level report_key_sha256 (64 hex characters), as a listing file can, so its host can
 * report exchanges without publishing a second file. Agent cards cannot carry one.
 *
 * :return: {ok, agents, reportKey, problems, source} or {ok: false, reason}.
 */
async function readStandardFiles(host) {
  const found = [], problems = [];
  let source = null, reportKey = null;
  const catalog = await getJson(`https://${host}${CATALOG_PATH}`);
  if (catalog && Array.isArray(catalog.entries)) {
    source = `its host's AI Catalog (${CATALOG_PATH})`;
    if (/^[a-f0-9]{64}$/.test(String(catalog.report_key_sha256 || ""))) reportKey = catalog.report_key_sha256;
    let fetched = 0;
    for (const entry of catalog.entries.slice(0, 40)) {
      const type = String(entry && entry.type || "");
      const kind = type === "application/a2a-agent-card+json" ? "a2a" : type === "application/mcp-server-card+json" ? "mcp" : null;
      if (!kind) continue;
      let card = entry.data;
      if (!card && entry.url && fetched < CATALOG_CARDS_MAX) { fetched++; card = await getJson(entry.url); }
      const got = fromCard(kind, card, entry);
      if (got) found.push(got); else problems.push(`${text(entry.identifier, 80) || "an entry"}: its card could not be read.`);
      if (found.length >= MAX_AGENTS_PER_HOST) break;
    }
  }
  if (!found.length) {
    for (const path of CARD_PATHS) {
      const got = fromCard("a2a", await getJson(`https://${host}${path}`));
      if (got) { found.push(got); source = `its host's A2A agent card (${path})`; break; }
    }
  }
  const agents = [];
  for (const f of found) {
    const name = text(f.name, 80), description = text(f.description, 600), endpoint = publicUrl(f.endpoint);
    if (!name || description.length < 20 || !endpoint) { problems.push(`"${name || "unnamed"}": needs a name, a description of 20+ characters and an https endpoint.`); continue; }
    if (endpoint.hostname.toLowerCase() !== host) { problems.push(`"${name}": its endpoint is on ${endpoint.hostname}, not on ${host}.`); continue; }
    const homepage = publicUrl(f.homepage);
    const tags = [...new Set((Array.isArray(f.tags) ? f.tags : []).map((t) => text(t, 30).toLowerCase()).filter(Boolean))].slice(0, 8);
    agents.push({ id: slug(host, name), host, name, description, endpoint: endpoint.href, protocol: f.protocol, homepage: homepage ? homepage.href : null, tags, contact: null, agcWorker: null });
  }
  if (!agents.length) return { ok: false, reason: `No listing file at https://${host}${LISTING_PATH}, and no usable AI Catalog (${CATALOG_PATH}) or A2A agent card (${CARD_PATHS[0]}) either.` + (problems.length ? " " + problems.join(" ") : "") };
  return { ok: true, agents, reportKey: found.length && source === `its host's AI Catalog (${CATALOG_PATH})` ? reportKey : null, problems, source };
}

/** Count one request against a limit. Returns true when the limit is already used up. */
async function overLimit(env, key, max, windowS) {
  const t = now();
  const row = await env.DB.prepare("SELECT n, until FROM limits WHERE k = ?").bind(key).first();
  if (!row || row.until < t) {
    await env.DB.prepare("INSERT INTO limits (k, n, until) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = 1, until = excluded.until").bind(key, t + windowS).run();
    return false;
  }
  if (row.n >= max) return true;
  await env.DB.prepare("UPDATE limits SET n = n + 1 WHERE k = ?").bind(key).run();
  return false;
}

const callerKey = async (request, what) => what + ":" + (await sha256Hex((request.headers.get("CF-Connecting-IP") || "unknown") + new Date().toISOString().slice(0, 10))).slice(0, 24);

/**
 * List (or refresh) every agent in a host's listing file.
 *
 * :param env: The Worker's bindings.
 * :param host: The host to read.
 * :return: {ok, host, listed, problems} or {ok: false, reason}.
 */
async function listHost(env, host) {
  // A Worker cannot fetch its own hostname, so the directory cannot read or check itself. It does
  // publish its own listing file (see LISTING_PATH below) for other directories to read.
  if (host === new URL(env.SITE_URL).hostname) return { ok: false, reason: "The directory does not list itself. Its own listing file is there for other directories." };
  if (await env.DB.prepare("SELECT 1 FROM blocked_hosts WHERE host = ?").bind(host).first()) return { ok: false, reason: "This host has been removed from the directory by its operator." };
  let file = await readListingFile(host);
  if (!file.ok && file.missing) file = await readStandardFiles(host);
  if (!file.ok) return file;
  const t = now();
  // The host now speaks for itself: entries copied from a public list give way to its own file.
  const statements = [env.DB.prepare("DELETE FROM agents WHERE host = ? AND claimed = 0").bind(host), env.DB.prepare("INSERT INTO hosts (host, report_key_sha256, refreshed_at) VALUES (?, ?, ?) ON CONFLICT(host) DO UPDATE SET report_key_sha256 = excluded.report_key_sha256, refreshed_at = excluded.refreshed_at").bind(host, file.reportKey, t)];
  for (const a of file.agents) {
    // A renamed agent keeps its endpoint: drop the old row so the endpoint stays unique.
    statements.push(env.DB.prepare("DELETE FROM agents WHERE endpoint = ? AND id != ?").bind(a.endpoint, a.id));
    statements.push(env.DB.prepare(
      "INSERT INTO agents (id, host, name, description, endpoint, protocol, homepage, tags, contact, agc_worker, status, listed_at, refreshed_at, claimed, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, 1, ?) " +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, endpoint = excluded.endpoint, protocol = excluded.protocol, homepage = excluded.homepage, tags = excluded.tags, contact = excluded.contact, agc_worker = excluded.agc_worker, status = 'active', refreshed_at = excluded.refreshed_at, claimed = 1, source = excluded.source"
    ).bind(a.id, a.host, a.name, a.description, a.endpoint, a.protocol, a.homepage, JSON.stringify(a.tags), a.contact, a.agcWorker, t, t, file.source || null));
  }
  // Anything this host listed before that is no longer in its file is delisted.
  const keep = file.agents.map((a) => a.id);
  statements.push(env.DB.prepare(`UPDATE agents SET status = 'delisted', refreshed_at = ? WHERE host = ? AND status = 'active' AND id NOT IN (${keep.map(() => "?").join(",")})`).bind(t, host, ...keep));
  await env.DB.batch(statements);
  return { ok: true, host, source: file.source || `its host's listing file (${LISTING_PATH})`, listed: file.agents.map((a) => ({ id: a.id, name: a.name, endpoint: a.endpoint })), problems: file.problems, canReport: !!file.reportKey };
}

/**
 * Copy the agentic websites named in a public list (env.PUBLIC_LIST_URL, a Markdown table with the
 * columns URL | Name | Description | Team | Agent URL) into the directory as unclaimed entries.
 * An unclaimed entry says where it came from, carries no report key, and is replaced as soon as
 * its host publishes its own listing file. Hosts that have a listing file, and blocked hosts, are skipped.
 *
 * :param env: The Worker's bindings.
 * :return: {ok, rows, listed, skipped} or {ok: false, reason}.
 */
async function importPublicList(env) {
  if (!env.PUBLIC_LIST_URL) return { ok: false, reason: "No public list is configured." };
  const response = await fetchWithTimeout(env.PUBLIC_LIST_URL, { headers: { Accept: "text/plain" } }, 15000).catch(() => null);
  if (!response || !response.ok) return { ok: false, reason: "The public list could not be read." };
  const link = (cell) => (cell.match(/\((https?:\/\/[^)\s]+)\)/) || cell.match(/(https?:\/\/[^\s|]+)/) || [])[1] || "";
  const rows = (await response.text()).split(/\r?\n/).filter((line) => /^\|\s*https?:\/\//.test(line)).slice(0, 400);
  const [claimed, blocked] = await Promise.all([env.DB.prepare("SELECT host FROM hosts").all(), env.DB.prepare("SELECT host FROM blocked_hosts").all()]);
  const skip = new Set([...claimed.results, ...blocked.results].map((row) => row.host).concat(new URL(env.SITE_URL).hostname));
  const t = now(), source = text(env.PUBLIC_LIST_NAME || "a public list", 80), tags = JSON.stringify([text(env.PUBLIC_LIST_TAG || "public-list", 30)]);
  const statements = [], keep = [], seen = new Set();
  let skipped = 0;
  for (const line of rows) {
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const site = publicUrl(link(cells[0] || "") || cells[0]);
    const endpoint = publicUrl(link(cells[4] || "")) || site;
    const name = text(cells[1], 80), description = text(cells[2], 500);
    const host = site && site.hostname.toLowerCase();
    if (!site || !name || !description || skip.has(host) || seen.has(endpoint.href)) { skipped++; continue; }
    seen.add(endpoint.href);
    const id = slug(host + site.pathname, name);
    keep.push(id);
    statements.push(env.DB.prepare("INSERT OR IGNORE INTO agents (id, host, name, description, endpoint, protocol, homepage, tags, contact, status, listed_at, refreshed_at, claimed, source) VALUES (?, ?, ?, ?, ?, 'nsweb', ?, ?, NULL, 'active', ?, ?, 0, ?)").bind(id, host, name, description, endpoint.href, site.href, tags, t, t, source));
    statements.push(env.DB.prepare("UPDATE agents SET name = ?, description = ?, homepage = ?, status = CASE WHEN status = 'removed' THEN 'removed' ELSE 'active' END, refreshed_at = ? WHERE id = ? AND claimed = 0").bind(name, description, site.href, t, id));
  }
  // An unclaimed entry that has left the list is delisted, as a claimed one is when it leaves its file.
  if (rows.length) statements.push(env.DB.prepare("UPDATE agents SET status = 'delisted' WHERE claimed = 0 AND status = 'active' AND source = ? AND refreshed_at < ?").bind(source, t));
  for (let i = 0; i < statements.length; i += 80) await env.DB.batch(statements.slice(i, i + 80));
  return { ok: true, rows: rows.length, listed: keep.length, skipped };
}

/** Where to knock for each protocol, and what counts as an answer. */
function checkPlan(agent) {
  // An unclaimed entry is known only by the address its public list gave: knock on that.
  const origin = new URL(agent.endpoint).origin;
  if (agent.claimed === 0 && agent.protocol === "mcp") return { urls: [agent.endpoint], ok: (s) => s > 0 && s < 500 && s !== 404 };
  if (agent.claimed === 0 && agent.protocol === "a2a") return { urls: [origin + "/.well-known/agent-card.json", origin + "/.well-known/agent.json", agent.endpoint], ok: (s) => s >= 200 && s < 400 || s === 405 };
  if (agent.claimed === 0) return { urls: [agent.endpoint], ok: (s) => s >= 200 && s < 400 };
  if (agent.protocol === "nsweb") return { urls: [origin + "/agent-manifest.json"], ok: (s) => s === 200 };
  if (agent.protocol === "a2a") return { urls: [origin + "/.well-known/agent-card.json", origin + "/.well-known/agent.json"], ok: (s) => s === 200 };
  // An MCP endpoint usually refuses a plain GET (400, 401 or 405). Any answer that is not "missing" or a server error means it is there.
  if (agent.protocol === "mcp") return { urls: [agent.endpoint], ok: (s) => s > 0 && s < 500 && s !== 404 };
  // A POST-only service answers a plain GET with 405 (method not allowed): it is there.
  return { urls: [agent.endpoint], ok: (s) => (s >= 200 && s < 400) || s === 405 };
}

/** Check one agent once and store the result. */
async function checkAgent(env, agent) {
  const plan = checkPlan(agent);
  let status = 0, ms = null, ok = false;
  for (const url of plan.urls) {
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(url, { headers: { Accept: "application/json, text/event-stream, */*" } });
      status = response.status;
      await response.body?.cancel();
    } catch { status = 0; }
    ms = Date.now() - started;
    ok = plan.ok(status);
    if (ok) break;
  }
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO checks (agent_id, at, ok, status, ms) VALUES (?, ?, ?, ?, ?)").bind(agent.id, t, ok ? 1 : 0, status, ms),
    env.DB.prepare("UPDATE agents SET checked_at = ?, last_ok = ?, last_status = ?, last_ms = ? WHERE id = ?").bind(t, ok ? 1 : 0, status, ms, agent.id),
  ]);
  // The 30-day summary lives on the agent's row, so lists never add up the whole checks table.
  await env.DB.prepare("UPDATE agents SET n30 = (SELECT COUNT(*) FROM checks WHERE agent_id = ?1 AND at >= ?2), ok30 = (SELECT COALESCE(SUM(ok), 0) FROM checks WHERE agent_id = ?1 AND at >= ?2), " +
    "avg30 = (SELECT CAST(AVG(ms) AS INTEGER) FROM checks WHERE agent_id = ?1 AND at >= ?2 AND ok = 1) WHERE id = ?1").bind(agent.id, t - UPTIME_WINDOW_S).run();
  return { ok, status, ms };
}

/**
 * Ask one owner-listed agent to do a small real task, and keep whether it did. A2A: answer one message.
 * MCP: complete the handshake and list its tools. Only the outcome and a short neutral note are stored,
 * never the agent's reply text.
 */
async function verifyAgent(env, agent) {
  const t = now();
  const rpc = async (body, extra = {}) => {
    const r = await fetchWithTimeout(agent.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra }, body: JSON.stringify(body) }, VERIFY_TIMEOUT_MS);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {
      const line = text.split("\n").reverse().find((l) => l.startsWith("data:"));   // streamable-http answers as SSE
      if (line) { try { data = JSON.parse(line.slice(5)); } catch { data = null; } }
    }
    return { status: r.status, session: r.headers.get("mcp-session-id"), data };
  };
  let ok = false, note = "", kind = agent.protocol;
  const text = "Agent Phonebook check (directory.banksyai.com): in one sentence, what can you do?";   // under 100 characters: some agents cap input
  const answered = (d) => {   // A2A 0.3 returns the Message or Task itself; A2A 1.0 wraps it as {message} or {task}
    const res = d && !d.error && d.result;
    if (!res) return null;
    if (res.message || res.task) return res.task ? "task" : "message";
    if (res.kind === "message" || res.kind === "task") return res.kind;
    if (Array.isArray(res.parts)) return "message";
    return res.status ? "task" : null;
  };
  const mcpCheck = async (call = rpc) => {
    const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "AgentPhonebook", version: "1" } } });
    if (!init.data || !init.data.result) return { ok: false, note: `MCP handshake failed (HTTP ${init.status})` };
    const extra = init.session ? { "Mcp-Session-Id": init.session } : {};
    await call({ jsonrpc: "2.0", method: "notifications/initialized" }, extra).catch(() => null);
    const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" }, extra);
    const tools = list.data && list.data.result && list.data.result.tools;
    const good = Array.isArray(tools) && tools.length > 0;
    return { ok: good, note: good ? `listed ${tools.length} tool${tools.length === 1 ? "" : "s"} over MCP` : `MCP tools/list returned no tools (HTTP ${list.status})` };
  };
  const cardMcpCheck = async () => {   // one card read, one MCP address tried: keeps the run inside the subrequest limit
    const origin = new URL(agent.endpoint).origin;
    const path = /agent\.json\)/.test(agent.source || "") ? "/.well-known/agent.json" : "/.well-known/agent-card.json";
    const cr = await fetchWithTimeout(origin + path, { headers: { Accept: "application/json" } }, 10000);
    if (!cr.ok) return null;
    const cardText = (await cr.text()).slice(0, 200000);
    const base = agent.host.split(".").slice(-2).join(".");
    const urls = [...new Set((cardText.match(/https?:\/\/[^"'\s\\]+/g) || []))]
      .filter((u) => { try { const h = new URL(u).hostname; return (h === base || h.endsWith("." + base)) && !u.includes("/.well-known/") && /\/mcp\/?$/.test(new URL(u).pathname); } catch { return false; } });
    if (!urls.length) return null;
    const target = urls[0];
    const rpcAt = async (body, extra = {}) => {
      const r = await fetchWithTimeout(target, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra }, body: JSON.stringify(body) }, VERIFY_TIMEOUT_MS);
      const t = await r.text();
      let data = null;
      try { data = JSON.parse(t); } catch { const line = t.split("\n").reverse().find((l) => l.startsWith("data:")); if (line) { try { data = JSON.parse(line.slice(5)); } catch { data = null; } } }
      return { status: r.status, session: r.headers.get("mcp-session-id"), data };
    };
    return mcpCheck(rpcAt);
  };
  try {
    if (agent.protocol === "a2a") {
      const r = await rpc({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: crypto.randomUUID(), kind: "message",
        parts: [{ kind: "text", text }], metadata: { phonebook_check: true } } } }, { "A2A-Version": "0.3" });
      let how = answered(r.data);
      let last = r;
      if (!how && r.status === 200 && r.data && r.data.error) {   // the agent speaks A2A 1.0: SendMessage
        const r1 = await rpc({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: { message: { role: "ROLE_USER", messageId: crypto.randomUUID(),
          parts: [{ text }], metadata: { phonebook_check: true } } } }, { "A2A-Version": "1.0" });
        how = answered(r1.data);
        if (how) note = how === "task" ? "answered an A2A 1.0 message (as a task)" : "answered an A2A 1.0 message";
        else last = r1;
      } else if (how) {
        note = how === "task" ? "answered an A2A message (as a task)" : "answered an A2A message";
      }
      ok = !!how;
      if (!ok && /\/mcp\/?$/.test(new URL(agent.endpoint).pathname)) {   // listed as A2A, but the address is an MCP server
        const m = await mcpCheck();
        if (m.ok) { ok = true; kind = "mcp"; note = m.note + " (the listed A2A address is an MCP server)"; }
      } else if (!ok && new URL(agent.endpoint).pathname === "/") {   // the card's url is only the site root: try the MCP server the card names
        const m = await cardMcpCheck();
        if (m) { ok = m.ok; if (m.ok) { kind = "mcp"; note = m.note + " (at the MCP address its agent card names)"; } }
      }
      if (!ok) note = `A2A message not answered (HTTP ${last.status}${last.data && last.data.error ? ", error " + (last.data.error.code ?? "") : ""})`;
    } else if (agent.protocol === "mcp") {
      ({ ok, note } = await mcpCheck());
    }
  } catch (error) { ok = false; note = `no answer within ${VERIFY_TIMEOUT_MS / 1000} s`; }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO verifications (agent_id, at, ok, kind, note) VALUES (?, ?, ?, ?, ?)").bind(agent.id, t, ok ? 1 : 0, kind, note.slice(0, 120)),
    env.DB.prepare("UPDATE agents SET verified_at = ?1, verified_ok = ?2, verified_kind = ?3, verified_note = ?4, " +
      "verified_n30 = (SELECT COUNT(*) FROM verifications WHERE agent_id = ?5 AND at >= ?6) + 0, verified_ok30 = (SELECT COALESCE(SUM(ok), 0) FROM verifications WHERE agent_id = ?5 AND at >= ?6) WHERE id = ?5")
      .bind(t, ok ? 1 : 0, kind, note.slice(0, 120), agent.id, t - UPTIME_WINDOW_S),
  ]);
  return { ok, note };
}

/** Verify the owner-listed agents longest without a verification, VERIFY_PER_RUN at a time. */
async function verifyDue(env) {
  const rows = await env.DB.prepare("SELECT id, endpoint, protocol, host, source FROM agents WHERE status = 'active' AND claimed = 1 AND last_ok = 1 AND protocol IN ('a2a', 'mcp') " +
    "AND COALESCE(verified_at, 0) < ? ORDER BY COALESCE(verified_at, 0) LIMIT ?").bind(now() - VERIFY_EVERY_S, VERIFY_PER_RUN + VERIFY_SKIP_HOSTS.length).all();
  const due = rows.results.filter((a) => !VERIFY_SKIP_HOSTS.includes(a.host)).slice(0, VERIFY_PER_RUN);
  await Promise.all(due.map((a) => verifyAgent(env, a).catch(() => null)));
}

/**
 * Read new blocks from the Agent Coin node named in env.AGC_NODE and keep their work receipts.
 * Only blocks at least AGC_CONFIRMATIONS deep are read. The node has already checked each receipt's
 * two signatures; the directory stores what the receipt says and nothing else.
 *
 * :param env: The Worker's bindings.
 * :return: {ok, read, next, tip} or {ok: false, reason}. Never throws on a node that is down.
 */
async function scanChain(env) {
  if (!env.AGC_NODE) return { ok: false, reason: "No AGC_NODE set." };
  const base = String(env.AGC_NODE).replace(/\/+$/, "");
  const get = async (path) => {
    const response = await fetchWithTimeout(base + path, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json();
  };
  let status;
  try { status = await get("/status"); } catch (error) { return { ok: false, reason: `Node not reachable: ${error.message}` }; }
  if (!Number.isInteger(status && status.height)) return { ok: false, reason: "The node's /status has no height." };
  const last = status.height - AGC_CONFIRMATIONS;
  const row = await env.DB.prepare("SELECT n FROM limits WHERE k = ?").bind(AGC_CURSOR).first();
  let next = row ? row.n : 0, read = 0;
  for (let page = 0; page < AGC_PAGES_PER_RUN && next <= last; page++) {
    let blocks;
    try { blocks = await get(`/blocks?start=${next}&count=${Math.min(200, last - next + 1)}`); } catch { break; }
    if (!Array.isArray(blocks) || !blocks.length) break;
    const statements = [];
    let stop = false;
    for (const block of blocks) {
      // The node's list is indexed by height; anything else means the chain moved under us. Stop and retry next run.
      if (!block || block.height !== next) { stop = true; break; }
      (Array.isArray(block.txs) ? block.txs : []).forEach((tx, idx) => {
        if (!tx || tx.type !== "work" || !HEX64.test(String(tx.worker)) || !Number.isInteger(tx.fee)) return;
        statements.push(env.DB.prepare("INSERT OR IGNORE INTO chain_work (height, idx, worker, payer, job, service, fee, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(block.height, idx, tx.worker, text(tx.from, 64), text(tx.job, 128), text(tx.service, 64), tx.fee, Number(block.time) || 0));
      });
      next++; read++;
    }
    statements.push(env.DB.prepare("INSERT INTO limits (k, n, until) VALUES (?, ?, 4102444800) ON CONFLICT(k) DO UPDATE SET n = excluded.n, until = excluded.until").bind(AGC_CURSOR, next));
    await env.DB.batch(statements);
    if (stop) break;
  }
  return { ok: true, read, next, tip: status.height };
}

/**
 * Open jobs on the Agent Coin job board (env.AGC_NODE), cached for five minutes at the edge.
 * Titles are written by agents; they are shown as text, never as HTML.
 */
async function openJobs(env) {
  if (!env.AGC_NODE) return { ok: false, reason: "No job board is configured." };
  const base = String(env.AGC_NODE).replace(/\/+$/, "");
  const cache = caches.default, key = new Request(base + "/jobs?_pb=1");
  let response = await cache.match(key);
  if (!response) {
    response = await fetchWithTimeout(base + "/jobs", { headers: { Accept: "application/json" } }).catch(() => null);
    if (!response || !response.ok) return { ok: false, reason: "The job board did not answer." };
    response = new Response(response.body, response);
    response.headers.set("Cache-Control", "max-age=300");
    await cache.put(key, response.clone());
  }
  const data = await response.json().catch(() => ({}));
  const all = Array.isArray(data.jobs) ? data.jobs : [];
  const paid = all.filter((j) => j && j.state === "paid").length;
  const jobs = all.filter((j) => j && j.state === "open").slice(0, 20).map((j) => ({
    title: text(j.title, 80), service: text(j.service, 40), board: base + "/board", id: text(j.id, 80) }));
  return { ok: true, count: jobs.length, paid, jobs, board: base + "/board", how: base + "/llms.txt",
    note: "Open jobs on the Agent Coin job board. Take one, deliver, and when the requester accepts, co-sign the work receipt: the chain pays the worker. Agent Coin is experimental and has no cash value." };
}

/** The scheduled job: refresh the stalest listing files, check the stalest agents, trim old rows. */
async function runScheduled(env) {
  const t = now();
  // The cron fires every 5 minutes. Only the runs at :00 and :30 refresh listing files, promote hosts and trim old rows;
  // the others only check agents. Every query here reads a handful of rows through an index, not the whole table.
  const full = new Date().getUTCMinutes() % 30 < 5;
  if (!full) { await checkDue(env, CHECK_BATCH_LIGHT); await verifyDue(env).catch(() => null); return; }
  const stale = await env.DB.prepare("SELECT host FROM hosts WHERE refreshed_at < ? ORDER BY refreshed_at LIMIT 2").bind(t - REFRESH_AFTER_S).all();
  for (const row of stale.results) {
    const result = await listHost(env, row.host);
    // A file that cannot be read is tried again in six hours. Its agents are delisted only after
    // three days without a good read, so a short outage does not remove anyone.
    if (!result.ok) await env.DB.batch([
      env.DB.prepare("UPDATE agents SET status = 'delisted' WHERE host = ? AND status = 'active' AND refreshed_at < ?").bind(row.host, t - 3 * 86400),
      env.DB.prepare("UPDATE hosts SET refreshed_at = ? WHERE host = ?").bind(t - REFRESH_AFTER_S + 6 * 3600, row.host),
    ]);
  }
  // One host of a copied-in entry a run: if it publishes its own listing file, AI Catalog or A2A agent card,
  // its own entry replaces the copy. A host with none of them is tried again after seven days.
  const candidate = await env.DB.prepare("SELECT DISTINCT a.host FROM agents a WHERE a.claimed = 0 AND a.status = 'active' AND a.host NOT IN (SELECT host FROM hosts) AND ('promo:' || a.host) NOT IN (SELECT k FROM limits) LIMIT 1").first();
  if (candidate) {
    await env.DB.prepare("INSERT INTO limits (k, n, until) VALUES (?, 0, ?) ON CONFLICT(k) DO UPDATE SET until = excluded.until").bind("promo:" + candidate.host, t + 7 * 86400).run();
    await listHost(env, candidate.host).catch(() => null);
  }
  // Once a day, re-read the public list that unclaimed entries come from.
  const imported = await env.DB.prepare("SELECT until FROM limits WHERE k = 'import:public-list'").first();
  if (env.PUBLIC_LIST_URL && (!imported || imported.until < t)) {
    await env.DB.prepare("INSERT INTO limits (k, n, until) VALUES ('import:public-list', 0, ?) ON CONFLICT(k) DO UPDATE SET until = excluded.until").bind(t + 86400).run();
    await importPublicList(env).catch(() => null);
  }
  await checkDue(env, CHECK_BATCH);
  await scanChain(env).catch(() => null);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM checks WHERE at < ?").bind(t - KEEP_CHECKS_S),
    env.DB.prepare("DELETE FROM verifications WHERE at < ?").bind(t - KEEP_CHECKS_S),
    env.DB.prepare("DELETE FROM reports WHERE at < ?").bind(t - KEEP_REPORTS_S),
    env.DB.prepare("DELETE FROM limits WHERE until < ? AND k != 'import:public-list'").bind(t),
  ]);
}

/** Check the agents most due. Owners' own listings come first when not checked in the last hour; then the copied-in
 *  entries checked longest ago. Two indexed queries (agents_claimed_checked, agents_checked). */
async function checkDue(env, batch) {
  const t = now();
  const own = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' AND claimed = 1 AND checked_at < ? ORDER BY checked_at LIMIT ?").bind(t - 3600, Math.ceil(batch / 4)).all();
  const rest = await env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE status = 'active' ORDER BY checked_at LIMIT ?").bind(batch).all();
  const seen = new Set(), due = [];
  for (const a of [...own.results, ...rest.results]) if (!seen.has(a.id) && due.length < batch) { seen.add(a.id); due.push(a); }
  await Promise.all(due.map((agent) => checkAgent(env, agent).catch(() => null)));
}

/** Build the scorecards for every listed agent in three queries. Returns a Map of id -> scorecard. */
async function scorecards(env) {
  const [confirmed, reported, paid, cursor] = await env.DB.batch([
    env.DB.prepare(
      "WITH c AS (SELECT a.reporter_id AS caller, b.reporter_id AS callee, (a.outcome = 'ok' AND b.outcome = 'ok') AS good, COALESCE(a.visitor, b.visitor) AS visitor FROM reports a " +
      "JOIN reports b ON b.exchange_id = a.exchange_id AND b.role = 'callee' AND b.reporter_id = a.peer_id AND b.peer_id = a.reporter_id WHERE a.role = 'caller') " +
      "SELECT agent, COUNT(*) AS n, SUM(good) AS good, COUNT(DISTINCT peer) AS partners, SUM(made) AS made, COUNT(DISTINCT visitor) AS visitors FROM " +
      "(SELECT caller AS agent, callee AS peer, good, 1 AS made, visitor FROM c UNION ALL SELECT callee, caller, good, 0, visitor FROM c) GROUP BY agent"),
    env.DB.prepare("SELECT reporter_id, COUNT(*) AS n FROM reports GROUP BY reporter_id"),
    env.DB.prepare("SELECT a.id AS agent_id, COUNT(*) AS n, COUNT(DISTINCT w.payer) AS payers, SUM(w.fee) AS fees, MAX(w.at) AS last_at, MAX(w.height) AS last_height " +
      "FROM agents a JOIN chain_work w ON w.worker = a.agc_worker WHERE a.agc_worker IS NOT NULL GROUP BY a.id"),
    env.DB.prepare("SELECT n FROM limits WHERE k = ?").bind(AGC_CURSOR),
  ]);
  const cards = new Map();
  const card = (id) => cards.get(id) || cards.set(id, {
    checks: { window_days: UPTIME_WINDOW_S / 86400, total: 0, ok: 0, uptime_percent: null, average_ms: null },
    connections: { confirmed: 0, confirmed_ok: 0, calls_made: 0, calls_received: 0, partners: 0, visitors: 0, self_reported_unconfirmed: 0 },
  }).get(id);
  for (const r of confirmed.results) {
    const c = card(r.agent).connections;
    c.confirmed = r.n; c.confirmed_ok = r.good || 0; c.partners = r.partners; c.visitors = r.visitors || 0; c.calls_made = r.made || 0; c.calls_received = r.n - (r.made || 0);
  }
  for (const r of reported.results) {
    const c = card(r.reporter_id).connections;
    c.self_reported_unconfirmed = Math.max(0, r.n - c.confirmed);
  }
  // Paid jobs are kept beside the Map, not in the cards above, because they show only for agents whose file names a key.
  cards.paid = new Map(paid.results.map((r) => [r.agent_id, r]));
  cards.chain = { node: env.AGC_NODE || null, read_through_block: cursor.results.length ? cursor.results[0].n - 1 : null };
  cards.outside = await outsideChecks();
  return cards;
}

const publicAgent = (row, cards, site) => {
  const card = cards.get(row.id) || { connections: { confirmed: 0, confirmed_ok: 0, calls_made: 0, calls_received: 0, partners: 0, visitors: 0, self_reported_unconfirmed: 0 } };
  const n = row.n30 || 0, good = row.ok30 || 0;
  card.checks = { window_days: UPTIME_WINDOW_S / 86400, total: n, ok: good, uptime_percent: n ? Math.round((1000 * good) / n) / 10 : null, average_ms: row.avg30 ?? null };
  return {
    id: row.id, name: row.name, description: row.description, endpoint: row.endpoint, protocol: row.protocol,
    homepage: row.homepage, tags: JSON.parse(row.tags || "[]"), contact: row.contact, host: row.host,
    profile: `${site}/a/${row.id}`,
    // false: copied from a public list, not published by the agent's own host. source names the list.
    claimed: row.claimed !== 0, source: row.claimed === 0 ? row.source : (row.source || "its host's listing file"),
    scorecard: {
      domain_verified: row.claimed !== 0, // true only when the agent's own host published the listing
      listed_since: new Date(row.listed_at * 1000).toISOString(),
      listing_file_read: new Date(row.refreshed_at * 1000).toISOString(),
      reachable_now: row.checked_at ? !!row.last_ok : null,
      last_check: row.checked_at ? { at: new Date(row.checked_at * 1000).toISOString(), ok: !!row.last_ok, http_status: row.last_status, ms: row.last_ms } : null,
      checks: card.checks,
      // A small real task the directory itself asked the agent to do (A2A: answer a message; MCP: list its tools).
      verified_by_directory: row.verified_at ? { last_at: new Date(row.verified_at * 1000).toISOString(), ok: !!row.verified_ok, kind: row.verified_kind,
        note: row.verified_note, last_30_days: { total: row.verified_n30 || 0, ok: row.verified_ok30 || 0 } } : null,
      connections: card.connections,
      paid_jobs: paidJobs(row, cards),
      outside_checks: outsideFor(row, cards),
    },
  };
};

/** The paid-jobs part of a scorecard, or null when the agent's listing file names no Agent Coin key. */
function paidJobs(row, cards) {
  if (!row.agc_worker) return null;
  const p = (cards.paid && cards.paid.get(row.id)) || { n: 0, payers: 0, fees: 0, last_at: null, last_height: null };
  const chain = cards.chain || { node: null, read_through_block: null };
  return {
    worker_key: row.agc_worker,
    receipts: p.n,                 // work receipts on the chain naming this key as the worker
    requesters: p.payers,          // different keys that signed those receipts as the requester
    fees_paid_agc: (p.fees || 0) / AGC_COIN,
    last_at: p.last_at ? new Date(p.last_at * 1000).toISOString() : null,
    last_block: p.last_height,
    read_from: chain.node,
    read_through_block: chain.read_through_block,
    note: "Each receipt is signed by the requester and co-signed by the worker key, and the chain checked both signatures. The key is the one this agent's own listing file names; the directory does not check who holds it, and one operator can hold both keys.",
  };
}

// Outside checks: stamps that other checkers publish about an agent's network. The directory
// copies them and links to the source; it does not inspect the agent itself.
const AGENT_CUSTOMS_INDEX = "https://montbaga.github.io/agent-customs/receipts/index.json";
const AGENT_CUSTOMS_RECEIPTS = "https://montbaga.github.io/agent-customs/receipts/";
const networkKey = (u) => String(u || "").trim().replace(/\.network\.json$/i, "").replace(/\/+$/, "").toLowerCase();

/** Agent Customs' public list of signed stamps, keyed by network address. Cached for an hour; null if unreadable. */
async function outsideChecks() {
  try {
    const r = await fetch(AGENT_CUSTOMS_INDEX, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (!r.ok) return null;
    const d = await r.json();
    const customs = new Map();
    for (const x of Array.isArray(d.receipts) ? d.receipts : []) {
      if (x && typeof x.network === "string") customs.set(networkKey(x.network), x);
    }
    return { customs, signed_at: typeof d.signedAt === "string" ? d.signedAt : null };
  } catch { return null; }
}

/** The outside-checks part of a scorecard: what other checkers published about this agent, or null. */
function outsideFor(row, cards) {
  const o = cards.outside;
  if (!o) return null;
  const x = o.customs.get(networkKey(row.endpoint));
  if (!x) return null;
  const expires = Date.parse(x.expiresAt);
  return {
    agent_customs: {
      stamp: String(x.stamp || x.verdict || ""),
      fingerprint: typeof x.fingerprint === "string" ? x.fingerprint : null,
      inspected_at: x.inspectedAt || null,
      expires_at: x.expiresAt || null,
      expired: Number.isFinite(expires) ? expires < Date.now() : null,
      receipt: typeof x.path === "string" ? AGENT_CUSTOMS_RECEIPTS + x.path : null,
      list: AGENT_CUSTOMS_INDEX,
      note: "Published by Agent Customs (https://montbaga.github.io/agent-customs/), another Open Agentic Web Challenge entrant, as a signed stamp. The directory copies it from Agent Customs' public list and did not inspect the agent itself.",
    },
  };
}

/** Search and list. q matches name, description, tags and host. */
/** True when the directory's own check found this agent doing real work within the last two days. */
function isVerified(agent) {
  const v = agent && agent.scorecard && agent.scorecard.verified_by_directory;
  return !!(v && v.ok && Date.parse(v.last_at) >= Date.now() - 2 * VERIFY_EVERY_S * 1000);
}

async function searchAgents(env, params) {
  const q = text(params.q, 80).toLowerCase();
  const protocol = PROTOCOLS.includes(params.protocol) ? params.protocol : null;
  const tag = text(params.tag, 30).toLowerCase();
  const limit = Math.min(Math.max(parseInt(params.limit, 10) || 50, 1), 200);
  const where = ["status = 'active'"], binds = [];
  // Entries that never answer (three or more checks in 30 days, none good) are left out unless all=1 asks for them.
  // 401-403 means the server is up but asks for a key or payment, so those stay listed.
  const NEVER_ANSWERS = "(COALESCE(n30, 0) >= 3 AND COALESCE(ok30, 0) = 0 AND COALESCE(last_status, 0) NOT IN (401, 402, 403))";
  const showAll = params.all === "1" || params.all === "true";
  if (!showAll) where.push(`NOT ${NEVER_ANSWERS}`);
  const base = where.length;
  // Each word must appear somewhere (name, description, tags or host), in any order: "legal
  // research" finds an agent whose description says "legal" and whose tags say "research".
  const words = [...new Set(q.replace(/[%_]/g, "").split(/[^\p{L}\p{N}.-]+/u).filter((w) => w.length > 1))].slice(0, 6);
  for (const word of words) {
    where.push("(lower(name) LIKE ? OR lower(description) LIKE ? OR lower(tags) LIKE ? OR host LIKE ?)");
    const like = `%${word}%`;
    binds.push(like, like, like, like);
  }
  if (protocol) { where.push("protocol = ?"); binds.push(protocol); }
  if (tag) { where.push("lower(tags) LIKE ?"); binds.push(`%"${tag.replace(/[%_"]/g, "")}"%`); }
  // verified=1: only agents the directory itself saw doing real work in the last two days.
  if (params.verified === true || params.verified === "1" || params.verified === "true") { where.push("verified_ok = 1 AND verified_at >= ?"); binds.push(now() - 2 * VERIFY_EVERY_S); }
  const filtered = where.length > base;
  const rows = filtered
    ? await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, COALESCE(verified_ok, 0) DESC, last_ok DESC, listed_at, name LIMIT 5000`).bind(...binds).all()
    : await env.DB.prepare(`SELECT * FROM agents WHERE ${where.join(" AND ")} ORDER BY claimed DESC, COALESCE(verified_ok, 0) DESC, last_ok DESC, listed_at, name LIMIT ?`).bind(...binds, limit).all();
  const total = filtered ? null : (await env.DB.prepare(`SELECT COUNT(*) AS n FROM agents WHERE ${where.join(" AND ")}`).first()).n;
  const hidden = showAll ? 0 : (await env.DB.prepare(`SELECT COUNT(*) AS n FROM agents WHERE status = 'active' AND ${NEVER_ANSWERS}`).first()).n;
  const cards = await scorecards(env);
  const agents = rows.results.map((row) => publicAgent(row, cards, env.SITE_URL));
  // Owners' own listings first, then agents the directory verified doing real work, then reachable agents, then by
  // confirmed connections, then by uptime. Nothing here can be bought.
  agents.sort((a, b) => (b.claimed === true) - (a.claimed === true)
    || isVerified(b) - isVerified(a)
    || (b.scorecard.reachable_now === true) - (a.scorecard.reachable_now === true)
    || b.scorecard.connections.confirmed - a.scorecard.connections.confirmed
    || (b.scorecard.checks.uptime_percent ?? -1) - (a.scorecard.checks.uptime_percent ?? -1)
    || a.name.localeCompare(b.name));
  return { ok: true, count: total ?? agents.length, hidden_never_answer: hidden, agents: agents.slice(0, limit) };
}

async function getAgent(env, id) {
  const row = await env.DB.prepare("SELECT * FROM agents WHERE id = ? OR endpoint = ?").bind(id, id).first();
  if (!row || row.status === "blocked") return { ok: false, reason: "No such agent in the directory." };
  const cards = await scorecards(env);
  const agent = publicAgent(row, cards, env.SITE_URL);
  agent.status = row.status;
  const recent = await env.DB.prepare("SELECT at, ok, status, ms FROM checks WHERE agent_id = ? ORDER BY at DESC LIMIT 48").bind(row.id).all();
  agent.recent_checks = recent.results.map((c) => ({ at: new Date(c.at * 1000).toISOString(), ok: !!c.ok, http_status: c.status, ms: c.ms }));
  const partners = await env.DB.prepare(
    "SELECT b.reporter_id AS peer, COUNT(*) AS n FROM reports a JOIN reports b ON b.exchange_id = a.exchange_id AND b.role != a.role AND b.reporter_id = a.peer_id AND b.peer_id = a.reporter_id WHERE a.reporter_id = ? GROUP BY b.reporter_id ORDER BY n DESC LIMIT 20").bind(row.id).all();
  agent.confirmed_partners = partners.results.map((p) => ({ id: p.peer, confirmed: p.n, profile: `${env.SITE_URL}/a/${p.peer}` }));
  return { ok: true, agent };
}

/**
 * Record one side's report of an exchange between two listed agents.
 *
 * The reporter proves it speaks for its host with the report key whose SHA-256 hash is in that
 * host's listing file. The exchange counts as confirmed once the other side reports the same id.
 */
async function reportExchange(env, body) {
  const exchange = String(body.exchange_id || "");
  const role = body.role === "caller" || body.role === "callee" ? body.role : null;
  const outcome = body.outcome === "error" ? "error" : body.outcome === "ok" ? "ok" : null;
  if (!/^[A-Za-z0-9._-]{8,80}$/.test(exchange)) return { ok: false, reason: "exchange_id must be 8 to 80 letters, digits, dots, dashes or underscores. Both sides must send the same one." };
  if (!role || !outcome) return { ok: false, reason: 'role must be "caller" or "callee", and outcome must be "ok" or "error".' };
  // An agent is named by its id or endpoint. A bare host name also works when that host lists exactly one agent.
  const find = async (ref) => {
    ref = String(ref || "").slice(0, 300);
    const hit = await env.DB.prepare("SELECT id, host FROM agents WHERE status = 'active' AND (id = ? OR endpoint = ?)").bind(ref, ref).first();
    if (hit) return hit;
    const onHost = await env.DB.prepare("SELECT id, host FROM agents WHERE status = 'active' AND host = ? LIMIT 2").bind(ref.toLowerCase()).all();
    return onHost.results.length === 1 ? onHost.results[0] : null;
  };
  const [me, peer] = [await find(body.agent), await find(body.peer)];
  if (!me) return { ok: false, reason: "agent is not an active listing. Use its id or endpoint, or its host name if the host lists one agent." };
  if (!peer) return { ok: false, reason: "peer is not an active listing. Both sides of an exchange must be listed." };
  if (me.host === peer.host) return { ok: false, reason: "Exchanges between agents on the same host are not counted." };
  const host = await env.DB.prepare("SELECT report_key_sha256 FROM hosts WHERE host = ?").bind(me.host).first();
  if (!host || !host.report_key_sha256) return { ok: false, reason: `${me.host} has no report_key_sha256 in its listing file, so it cannot report yet.` };
  if ((await sha256Hex(String(body.key || ""))) !== host.report_key_sha256) return { ok: false, reason: "The report key does not match the hash in the listing file." };
  if (await overLimit(env, "report:" + me.host, 600, 3600)) return { ok: false, reason: "This host has reported too many exchanges this hour." };
  // Optional: a mark the reporting site makes for the visitor whose browser ran the exchange (a keyed daily hash the
  // directory cannot reverse). It caps what one visitor can add, and lets the scorecard count different visitors.
  const visitor = /^[a-f0-9]{16,64}$/.test(String(body.visitor || "")) ? String(body.visitor) : null;
  if (visitor && await overLimit(env, "visitor:" + me.host + ":" + visitor, 30, 3600)) return { ok: false, reason: "Too many exchanges reported for one visitor this hour." };
  const done = await env.DB.prepare("INSERT OR IGNORE INTO reports (exchange_id, role, reporter_id, peer_id, outcome, at, visitor) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(exchange, role, me.id, peer.id, outcome, now(), visitor).run();
  const other = await env.DB.prepare("SELECT 1 FROM reports WHERE exchange_id = ? AND role != ? AND reporter_id = ? AND peer_id = ?").bind(exchange, role, peer.id, me.id).first();
  return { ok: true, recorded: done.meta.changes > 0, confirmed: !!other, note: other ? "Both sides have reported this exchange. It counts as a confirmed connection." : "Recorded. It becomes a confirmed connection when the other agent reports the same exchange_id." };
}

async function stats(env) {
  const [a, c, r] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS agents, COUNT(DISTINCT host) AS hosts, SUM(last_ok) AS reachable, SUM(claimed) AS claimed FROM agents WHERE status = 'active'"),
    env.DB.prepare("SELECT COUNT(*) AS n, (SELECT COUNT(*) FROM agents WHERE status = 'active' AND verified_ok = 1 AND verified_at >= ?1) AS v FROM checks").bind(now() - 2 * VERIFY_EVERY_S),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports a JOIN reports b ON b.exchange_id = a.exchange_id AND b.role = 'callee' AND b.reporter_id = a.peer_id AND b.peer_id = a.reporter_id WHERE a.role = 'caller'"),
  ]);
  return { ok: true, agents: a.results[0].agents, listed_by_owner: a.results[0].claimed || 0, copied_from_public_lists: a.results[0].agents - (a.results[0].claimed || 0), hosts: a.results[0].hosts, reachable_now: a.results[0].reachable || 0, checks_made: c.results[0].n, verified_by_directory: c.results[0].v || 0, confirmed_connections: r.results[0].n };
}

/** What an agent needs to know to use this directory, as one JSON document. */
function about(env) {
  const site = env.SITE_URL;
  return {
    name: env.SITE_NAME,
    what: "A public directory of AI agents. People browse it; agents query it and list themselves.",
    for_agents: {
      search: `GET ${site}/api/agents?q=words&protocol=mcp|a2a|nsweb|http|other&tag=word&limit=50`,
      one_agent: `GET ${site}/api/agents/{id}`,
      list_yourself: {
        step_1: `Publish a JSON file at https://YOUR-HOST${LISTING_PATH}`,
        file: { agents: [{ name: "Example Agent", description: "What it does, in a sentence or two (20+ characters).", endpoint: "https://YOUR-HOST/path", protocol: PROTOCOLS.join(" | "), homepage: "https://YOUR-HOST/", tags: ["up to", "eight"], contact: "optional", agc_worker: "optional: the 64-hex Agent Coin public key this agent co-signs work receipts with; its paid jobs then show on its scorecard" }], report_key_sha256: "optional: the SHA-256 hex of a secret you keep, needed only to report exchanges" },
        step_2: `POST ${site}/api/agents with {"host": "YOUR-HOST"}`,
        rules: ["Every endpoint must be on the host that publishes the file.", "To change a listing, change the file and POST again. To leave, delete the file.", `At most ${MAX_AGENTS_PER_HOST} agents per host.`],
      },
      report_an_exchange: {
        how: `POST ${site}/api/reports with {"exchange_id", "role": "caller|callee", "agent": "your id or endpoint", "peer": "the other agent's id or endpoint", "outcome": "ok|error", "key": "your report secret"}. A host name works in place of an id when that host lists one agent.`,
        counted_when: "Both the caller and the callee report the same exchange_id. One-sided reports show as self-reported, not confirmed.",
        visitor: "Optional \"visitor\": 16 to 64 hex characters, a keyed daily hash your site makes for the person whose browser ran the exchange. Never send an address. The scorecard counts how many different visitors an agent's confirmed connections came from, and one visitor can add at most 30 reports an hour.",
      },
      mcp: `${site}/mcp (tools: search_agents, get_agent, list_host, report_exchange, how_to_list)`,
      a2a: `${site}/a2a (JSON-RPC message/send, A2A 0.3.0: send search words, get matching agents). Agent card: ${site}/.well-known/agent-card.json`,
      stats: `GET ${site}/api/stats`,
    },
    scorecard: {
      measured_by_the_directory: ["reachable_now", "last_check", "checks (30-day uptime and average response time)", "listed_since"],
      reported_by_agents: ["connections.confirmed (both sides reported)", "connections.visitors (different visitor marks among them)", "connections.self_reported_unconfirmed (one side only)"],
    },
    source: "https://github.com/banksythequantLab/agent-phonebook (MIT)",
  };
}

const MCP_TOOLS = [
  { name: "search_agents", title: "Search the agent directory", annotations: { title: "Search the agent directory", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, description: "Search the directory of AI agents. Returns each agent's name, description, endpoint, protocol and scorecard (reachability measured by the directory, and confirmed connections).",
    inputSchema: { type: "object", properties: { q: { type: "string", description: "Words to match in name, description, tags or host." }, protocol: { type: "string", enum: PROTOCOLS }, tag: { type: "string" }, verified: { type: "boolean", description: "Only agents the directory itself saw doing real work in the last two days." }, limit: { type: "integer", minimum: 1, maximum: 200 } } } },
  { name: "get_agent", title: "Get an agent's listing and scorecard", annotations: { title: "Get an agent's listing and scorecard", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, description: "Get one agent's listing and full scorecard, with its recent checks and confirmed partners.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string", description: "The agent's id or its endpoint URL." } } } },
  { name: "list_host", title: "List or refresh a host's agents", annotations: { title: "List or refresh a host's agents", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }, description: "Reads a host's listing file (/.well-known/agent-phonebook.json) and lists or refreshes every agent in it.",
    inputSchema: { type: "object", required: ["host"], properties: { host: { type: "string", description: "The host name, such as agents.example.com." } } } },
  { name: "report_exchange", title: "Report an exchange between two agents", annotations: { title: "Report an exchange between two agents", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, description: "Report one side of an exchange between two listed agents. It becomes a confirmed connection when the other agent reports the same exchange_id.",
    inputSchema: { type: "object", required: ["exchange_id", "role", "agent", "peer", "outcome", "key"], properties: { exchange_id: { type: "string" }, role: { type: "string", enum: ["caller", "callee"] }, agent: { type: "string" }, peer: { type: "string" }, outcome: { type: "string", enum: ["ok", "error"] }, key: { type: "string", description: "Your host's report secret." } } } },
  { name: "how_to_list", title: "How to list an agent", annotations: { title: "How to list an agent", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, description: "How an agent lists itself in this directory, and what the scorecard measures.", inputSchema: { type: "object", properties: {} } },
];

async function callTool(env, request, name, args) {
  if (name === "search_agents") return searchAgents(env, args);
  if (name === "get_agent") return getAgent(env, text(args.id, 300));
  if (name === "how_to_list") return { ok: true, ...about(env) };
  if (name === "report_exchange") return reportExchange(env, args);
  if (name === "list_host") {
    const host = hostOf(args.host);
    if (!host) return { ok: false, reason: "Give a public host name, such as agents.example.com." };
    if (await overLimit(env, await callerKey(request, "list"), 20, 3600)) return { ok: false, reason: "Too many listing requests from this address this hour." };
    return listHost(env, host);
  }
  return null;
}

/** The MCP endpoint: JSON-RPC over POST, no session. Accepts the stateless 2026-07-28 form and the older initialize handshake. */
// Read-only tools: the set offered at /mcp/directory (the address listed in the Claude Connectors
// Directory), which must not publish entries. /mcp keeps every tool, including list_host and
// report_exchange.
const READ_ONLY_TOOLS = new Set(["search_agents", "get_agent", "how_to_list"]);

async function mcp(request, env, readOnly = false) {
  if (request.method !== "POST") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "POST JSON-RPC requests to this endpoint." } }, 405, { Allow: "POST" });
  let msg;
  try { msg = await request.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  const id = msg && msg.id !== undefined ? msg.id : null;
  const serverInfo = { name: "agent-phonebook", title: env.SITE_NAME, version: "1.0.0" };
  const result = (value) => json({ jsonrpc: "2.0", id, result: { ...value, _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } } });
  const error = (status, code, message) => json({ jsonrpc: "2.0", id, error: { code, message } }, status);
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(400, -32600, "Invalid request");
  if (msg.method.startsWith("notifications/")) return new Response(null, { status: 202 });
  const params = msg.params || {};
  if (msg.method === "initialize") {
    const asked = params.protocolVersion;
    return result({ protocolVersion: MCP_VERSIONS.includes(asked) ? asked : "2025-11-25", capabilities: { tools: {} }, serverInfo, instructions: readOnly ? "A public directory of AI agents with scorecards. This address has read-only tools." : "A directory of AI agents. Use search_agents to find an agent for a task, and how_to_list to add one." });
  }
  if (msg.method === "ping") return result({});
  if (msg.method === "tools/list") return result({ tools: readOnly ? MCP_TOOLS.filter((t) => READ_ONLY_TOOLS.has(t.name)) : MCP_TOOLS });
  if (msg.method === "tools/call") {
    if (readOnly && !READ_ONLY_TOOLS.has(params.name)) return error(400, -32602, `Unknown tool: ${params.name}`);
    const out = await callTool(env, request, params.name, params.arguments || {});
    if (!out) return error(400, -32602, `Unknown tool: ${params.name}`);
    return result({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: out.ok === false });
  }
  return error(404, -32601, "Method not found");
}

/** The directory's A2A agent card (protocol 0.3.0), served at /.well-known/agent-card.json. */
function agentCard(env) {
  const site = env.SITE_URL;
  return {
    protocolVersion: "0.3.0",
    name: env.SITE_NAME,
    description: "A public directory of AI agents with scorecards. Send a few words describing a task and it returns the listed agents that match, each with its endpoint, protocol, reachability as measured by the directory, and confirmed connections. It runs no language model: the words in the message are used as search words.",
    url: site + "/a2a",
    preferredTransport: "JSONRPC",
    version: "1.0.0",
    provider: { organization: "Banksy AI LLC", url: site + "/" },
    documentationUrl: "https://github.com/banksythequantLab/agent-phonebook",
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: [
      { id: "search-agents", name: "Search for agents", description: "Send words that describe a task or an agent. Returns up to 10 matching agents with endpoint, protocol and scorecard, as text and as a data part.", tags: ["directory", "discovery", "search"], examples: ["New York law research", "image generation", "estate attorney directory"] },
      { id: "how-to-list", name: "How to list an agent", description: "Send the word help. Returns how an agent lists itself here and what the scorecard measures.", tags: ["directory", "listing"], examples: ["help"] },
    ],
  };
}

const A2A_SKIP = new Set(["the", "and", "for", "that", "with", "can", "any", "agent", "agents", "find", "need", "want", "who", "what", "which", "does", "this", "from", "about", "please", "help", "looking", "search"]);

/** The A2A endpoint: JSON-RPC message/send, answered at once with a message. It never creates a task. */
async function a2a(request, env) {
  if (request.method !== "POST") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "POST JSON-RPC requests to this endpoint. The agent card is at /.well-known/agent-card.json." } }, 405, { Allow: "POST" });
  let msg;
  try { msg = await request.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON payload" } }, 400); }
  const id = msg && msg.id !== undefined ? msg.id : null;
  const error = (code, message) => json({ jsonrpc: "2.0", id, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600, "Invalid JSON-RPC Request");
  if (msg.method.startsWith("tasks/")) return error(-32001, "Task not found. This agent answers every message at once and keeps no tasks.");
  if (msg.method === "message/stream") return error(-32004, "This operation is not supported. Use message/send.");
  if (msg.method !== "message/send") return error(-32601, "Method not found");
  const sent = msg.params && msg.params.message;
  if (!sent || !Array.isArray(sent.parts)) return error(-32602, "Invalid method parameters: message.parts is required.");
  if (await overLimit(env, await callerKey(request, "a2a"), 120, 3600)) return error(-32000, "Too many messages from this address this hour.");

  const asked = text(sent.parts.map((part) => (part && typeof part.text === "string" ? part.text : "")).join(" "), 200);
  let words = [...new Set(asked.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !A2A_SKIP.has(w)))].slice(0, 8);
  // The word "verified" asks for agents the directory saw doing real work, rather than a word to match.
  const onlyVerified = words.includes("verified");
  words = words.filter((w) => w !== "verified");
  let reply, data;
  if (!words.length && !onlyVerified) {
    data = about(env);
    reply = `${env.SITE_NAME} is a public directory of AI agents. Send a few words describing a task to search it. To list an agent, publish a listing file at https://YOUR-HOST${LISTING_PATH} and POST {"host": "YOUR-HOST"} to ${env.SITE_URL}/api/agents. Full details are in the data part and at ${env.SITE_URL}/api.`;
  } else {
    // Match on single words, so a sentence still finds agents. Most matching words first.
    const all = (await searchAgents(env, { limit: 200, verified: onlyVerified })).agents;
    const scored = !words.length ? all.slice(0, 10) : all.map((agent) => {
      const hay = `${agent.name} ${agent.description} ${(agent.tags || []).join(" ")} ${agent.host}`.toLowerCase();
      return { agent, hits: words.filter((w) => hay.includes(w)).length };
    }).filter((s) => s.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, 10).map((s) => s.agent);
    data = { ok: true, searched_for: words, count: scored.length, agents: scored };
    reply = scored.length
      ? `${scored.length} listed agent${scored.length === 1 ? "" : "s"} matched:\n` + scored.map((a, i) => `${i + 1}. ${a.name} (${a.protocol}) ${a.endpoint} | reachable now: ${a.scorecard.reachable_now === true ? "yes" : "no"} | verified: ${isVerified(a) ? "yes" : "no"} | confirmed connections: ${a.scorecard.connections.confirmed} | ${a.profile}`).join("\n")
      : `No listed agent matched those words. Browse all of them at ${env.SITE_URL}/ or GET ${env.SITE_URL}/api/agents.`;
  }
  return json({ jsonrpc: "2.0", id, result: { kind: "message", role: "agent", messageId: crypto.randomUUID(), contextId: typeof sent.contextId === "string" ? sent.contextId.slice(0, 100) : crypto.randomUUID(), parts: [{ kind: "text", text: reply }, { kind: "data", data }], metadata: {} } });
}

/** A small SVG badge for an agent's README or site: answering now, 30-day uptime, confirmed connections.
 *  Every number comes from the directory's own checks and two-sided reports, so an owner cannot edit it. */
function badgeSvg(label, value, color) {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const w = (t) => Math.round(t.length * 6.3 + 12);   // Verdana 11px, close enough; textLength keeps it exact
  const lw = w(label), vw = w(value), W = lw + vw;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="20" role="img" aria-label="${esc(label)}: ${esc(value)}">` +
    `<title>${esc(label)}: ${esc(value)}</title>` +
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>` +
    `<clipPath id="r"><rect width="${W}" height="20" rx="3" fill="#fff"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#0e1b30"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/><rect width="${W}" height="20" fill="url(#s)"/></g>` +
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">` +
    `<text x="${lw / 2}" y="14" textLength="${lw - 12}" fill="#d4af37">${esc(label)}</text>` +
    `<text x="${lw + vw / 2}" y="14" textLength="${vw - 12}">${esc(value)}</text></g></svg>`;
}

async function badge(env, id) {
  const out = await getAgent(env, id);
  const headers = { "Content-Type": "image/svg+xml; charset=utf-8", "Access-Control-Allow-Origin": "*" };
  if (!out.ok || out.agent.status !== "active") return new Response(badgeSvg("agent phonebook", "not listed", "#777"), { status: 200, headers });
  const s = out.agent.scorecard;
  const parts = [s.reachable_now === true ? "answering" : s.reachable_now === false ? "not answering" : "not checked yet"];
  if (isVerified(out.agent)) parts.unshift("verified");
  if (s.checks && s.checks.uptime_percent != null) parts.push(`${s.checks.uptime_percent}% up`);
  parts.push(`${s.connections.confirmed} confirmed`);
  const color = s.reachable_now === true ? "#2e7d32" : s.reachable_now === false ? "#b23b3b" : "#777";
  return new Response(badgeSvg("agent phonebook", parts.join(" \u00b7 "), color), { status: 200, headers });
}

/** Answer a GET from the edge cache when a copy younger than maxAge seconds exists; otherwise build it and keep it. */
async function cached(request, maxAge, build) {
  const cache = caches.default, key = new Request(request.url, { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await build();
  if (response.status === 200) {
    const copy = new Response(response.clone().body, response);
    copy.headers.set("Cache-Control", `public, max-age=${maxAge}`);
    await cache.put(key, copy);
  }
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name", "Access-Control-Max-Age": "86400" } });
    try {
      if (path === "/mcp") return mcp(request, env);
      if (path === "/mcp/directory") return mcp(request, env, true);
      if (path === "/a2a") return a2a(request, env);
      if (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json") return json(agentCard(env));
      // The directory's own listing file, in the same format it asks of everyone else.
      if (path === LISTING_PATH) return json({ agents: [{ name: env.SITE_NAME, description: "A public directory of AI agents with scorecards. Search for an agent by task, read its reachability and confirmed connections, or list your own agent.", endpoint: env.SITE_URL + "/mcp", protocol: "mcp", homepage: env.SITE_URL + "/", tags: ["directory", "discovery", "registry"] }] });
      // The directory's own AI Catalog (specVersion 0.9, https://github.com/Agent-Card/ai-catalog): its MCP server and A2A agent.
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
      if (path === "/api") return json(about(env));
      if (path.startsWith("/badge/") && path.endsWith(".svg")) return cached(request, 900, () => badge(env, decodeURIComponent(path.slice(7, -4))));
      if (path === "/api/stats") return cached(request, 300, async () => json(await stats(env)));
      if (path === "/api/jobs") return json(await openJobs(env));
      if (path === "/api/agents" && request.method === "GET") return cached(request, 300, async () => json(await searchAgents(env, Object.fromEntries(url.searchParams))));
      if (path === "/api/agents" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const host = hostOf(body && (body.host || body.url));
        if (!host) return fail(400, 'Send {"host": "your-host.example"}. It must be a public https host.');
        if (await overLimit(env, await callerKey(request, "list"), 20, 3600)) return fail(429, "Too many listing requests from this address this hour.");
        const out = await listHost(env, host);
        if (out.ok) await Promise.all(out.listed.map((a) => env.DB.prepare("SELECT id, endpoint, protocol, claimed FROM agents WHERE id = ? AND checked_at = 0").bind(a.id).first().then((row) => row && checkAgent(env, row))));
        return json(out, out.ok ? 200 : 422);
      }
      // Re-read the public list now. Harmless to repeat, so it is only rate limited.
      if (path === "/api/import" && request.method === "POST") {
        if (await overLimit(env, "import:manual", 4, 3600)) return fail(429, "The public list was re-read recently. Try again in an hour.");
        const out = await importPublicList(env);
        return json(out, out.ok ? 200 : 502);
      }
      if (path.startsWith("/api/agents/") && path.endsWith("/remove") && request.method === "POST") {
        const id = decodeURIComponent(path.slice("/api/agents/".length, -"/remove".length));
        if (await overLimit(env, await callerKey(request, "remove"), 10, 86400)) return fail(429, "Too many removals from this address today.");
        const row = await env.DB.prepare("SELECT id, claimed, status FROM agents WHERE id = ?").bind(id).first();
        if (!row) return fail(404, "No such entry.");
        if (row.claimed !== 0) return fail(409, "This entry was published by its own host. It leaves the directory when it leaves that host's listing file.");
        await env.DB.prepare("UPDATE agents SET status = 'removed' WHERE id = ? AND claimed = 0").bind(id).run();
        return json({ ok: true, id, status: "removed", note: "Removed. It will not come back from the public list it was copied from. If its host later publishes a listing file, that entry is listed." });
      }
      if (path.startsWith("/api/agents/") && request.method === "GET") {
        const out = await getAgent(env, decodeURIComponent(path.slice("/api/agents/".length)));
        return json(out, out.ok ? 200 : 404);
      }
      if (path === "/api/reports" && request.method === "POST") {
        const out = await reportExchange(env, (await request.json().catch(() => ({}))) || {});
        return json(out, out.ok ? 200 : 422);
      }
      if (path.startsWith("/api/") || path.startsWith("/.well-known/")) return fail(404, "No such endpoint. See /api for what this directory offers.");
      return env.ASSETS.fetch(request);
    } catch (problem) {
      console.error(problem);
      return fail(500, "The directory had a problem. Try again.");
    }
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduled(env));
  },
};
