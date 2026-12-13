"""One-off patch (Dec 10 2026): read the standard self-descriptions too.

A host with no /.well-known/agent-phonebook.json is read from, in order:
  1. its AI Catalog, /.well-known/ai-catalog.json (A2A agent cards and MCP server cards in it), then
  2. its A2A agent card, /.well-known/agent-card.json (or the older /.well-known/agent.json).
These count as published by the host (the host put them there), so the entries are listed as the host's own,
with the file named as the source. The scheduled job also tries, one host a run, the hosts of copied-in entries.
"""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()


def rep(old, new):
    global s
    assert s.count(old) == 1, old[:80]
    s = s.replace(old, new)


# readListingFile: say when the file is simply missing, so the standard files can be tried instead.
rep('''  if (!response.ok) return { ok: false, reason: `https://${host}${LISTING_PATH} answered ${response.status}. Publish the listing file there first.` };''',
    '''  if (!response.ok) return { ok: false, missing: response.status === 404 || response.status === 410, reason: `https://${host}${LISTING_PATH} answered ${response.status}. Publish the listing file there first.` };''')
rep('''    return { ok: false, reason: `Could not reach https://${host}${LISTING_PATH}` };''',
    '''    return { ok: false, missing: true, reason: `Could not reach https://${host}${LISTING_PATH}` };''')

rep('''/** Count one request against a limit.''', r'''const CATALOG_PATH = "/.well-known/ai-catalog.json";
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
 * :return: {ok, agents, reportKey: null, problems, source} or {ok: false, reason}.
 */
async function readStandardFiles(host) {
  const found = [], problems = [];
  let source = null;
  const catalog = await getJson(`https://${host}${CATALOG_PATH}`);
  if (catalog && Array.isArray(catalog.entries)) {
    source = `its host's AI Catalog (${CATALOG_PATH})`;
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
  return { ok: true, agents, reportKey: null, problems, source };
}

/** Count one request against a limit.''')

# listHost: fall back to the standard files; store where the listing came from.
rep('''  const file = await readListingFile(host);
  if (!file.ok) return file;''', '''  let file = await readListingFile(host);
  if (!file.ok && file.missing) file = await readStandardFiles(host);
  if (!file.ok) return file;''')
rep('''      "INSERT INTO agents (id, host, name, description, endpoint, protocol, homepage, tags, contact, agc_worker, status, listed_at, refreshed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, endpoint = excluded.endpoint, protocol = excluded.protocol, homepage = excluded.homepage, tags = excluded.tags, contact = excluded.contact, agc_worker = excluded.agc_worker, status = 'active', refreshed_at = excluded.refreshed_at"
    ).bind(a.id, a.host, a.name, a.description, a.endpoint, a.protocol, a.homepage, JSON.stringify(a.tags), a.contact, a.agcWorker, t, t));''',
    '''      "INSERT INTO agents (id, host, name, description, endpoint, protocol, homepage, tags, contact, agc_worker, status, listed_at, refreshed_at, claimed, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, 1, ?) " +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, endpoint = excluded.endpoint, protocol = excluded.protocol, homepage = excluded.homepage, tags = excluded.tags, contact = excluded.contact, agc_worker = excluded.agc_worker, status = 'active', refreshed_at = excluded.refreshed_at, claimed = 1, source = excluded.source"
    ).bind(a.id, a.host, a.name, a.description, a.endpoint, a.protocol, a.homepage, JSON.stringify(a.tags), a.contact, a.agcWorker, t, t, file.source || null));''')
rep('''  return { ok: true, host, listed: file.agents.map((a) => ({ id: a.id, name: a.name, endpoint: a.endpoint })), problems: file.problems, canReport: !!file.reportKey };''',
    '''  return { ok: true, host, source: file.source || `its host's listing file (${LISTING_PATH})`, listed: file.agents.map((a) => ({ id: a.id, name: a.name, endpoint: a.endpoint })), problems: file.problems, canReport: !!file.reportKey };''')

# scorecard / public view: say which file the listing came from.
rep('''source: row.claimed === 0 ? row.source : "its host's listing file",''',
    '''source: row.claimed === 0 ? row.source : (row.source || "its host's listing file"),''')

# scheduled: fewer stale hosts per run (a standard-file host can cost several fetches), and one copied-in host a run
# is tried for its own files; a host that has none is not tried again for seven days.
rep('''  const stale = await env.DB.prepare("SELECT host FROM hosts WHERE refreshed_at < ? ORDER BY refreshed_at LIMIT 3").bind(t - REFRESH_AFTER_S).all();''',
    '''  const stale = await env.DB.prepare("SELECT host FROM hosts WHERE refreshed_at < ? ORDER BY refreshed_at LIMIT 2").bind(t - REFRESH_AFTER_S).all();''')
rep('''  // Once a day, re-read the public list that unclaimed entries come from.''',
    '''  // One host of a copied-in entry a run: if it publishes its own listing file, AI Catalog or A2A agent card,
  // its own entry replaces the copy. A host with none of them is tried again after seven days.
  const candidate = await env.DB.prepare("SELECT DISTINCT a.host FROM agents a WHERE a.claimed = 0 AND a.status = 'active' AND a.host NOT IN (SELECT host FROM hosts) AND ('promo:' || a.host) NOT IN (SELECT k FROM limits) LIMIT 1").first();
  if (candidate) {
    await env.DB.prepare("INSERT INTO limits (k, n, until) VALUES (?, 0, ?) ON CONFLICT(k) DO UPDATE SET until = excluded.until").bind("promo:" + candidate.host, t + 7 * 86400).run();
    await listHost(env, candidate.host).catch(() => null);
  }
  // Once a day, re-read the public list that unclaimed entries come from.''')
open(p, "w", encoding="utf-8", newline="\n").write(s)

a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
rep('''`${a.host} (this host's own listing file)`)),''', '''`${a.host} (${a.source || "this host's own listing file"})`)),''')
open(a, "w", encoding="utf-8", newline="\n").write(s)
print("patched")
