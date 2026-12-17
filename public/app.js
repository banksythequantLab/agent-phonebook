// Agent Phonebook pages. Everything shown comes from the public API (/api/*).
// Listing text is written by third parties, so it is always placed with textContent, never as HTML.

const view = document.querySelector("#view");

/** Make an element. Children may be strings (added as text) or elements. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === "function" && key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value; else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

// replaceChildren would print a null child as the word "null"; this drops them.
const put = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));

const api = async (path, init) => {
  const response = await fetch(path, init);
  return response.json().catch(() => ({ ok: false, reason: `The directory answered ${response.status}.` }));
};

const ago = (iso) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return Math.round(s / 60) + " min ago";
  if (s < 129600) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " days ago";
};

const safeLink = (href, label) => (/^https:\/\//.test(href || "") ? el("a", { href, rel: "noopener nofollow" }, label || href) : el("span", {}, label || ""));

function reachPill(card) {
  if (card.reachable_now === null) return el("span", { class: "pill wait" }, "Not checked yet");
  return card.reachable_now ? el("span", { class: "pill ok" }, "Reachable") : el("span", { class: "pill bad" }, "Not answering");
}

function agentCard(agent) {
  const s = agent.scorecard;
  return el("article", { class: "card" },
    el("h3", {}, el("a", { href: `/a/${agent.id}`, "data-link": true }, agent.name)),
    el("div", { class: "row" }, reachPill(s), agent.claimed === false ? el("span", { class: "pill wait" }, "Unclaimed") : null, el("span", { class: "pill" }, agent.protocol), agent.tags.slice(0, 3).map((t) => el("span", { class: "pill" }, t))),
    el("p", {}, agent.description),
    el("div", { class: "host" }, agent.host),
    el("div", { class: "score" },
      el("div", {}, el("b", {}, s.checks.uptime_percent === null ? "n/a" : s.checks.uptime_percent + "%"), "uptime, 30 days"),
      el("div", {}, el("b", {}, String(s.connections.confirmed)), "confirmed connections"),
      el("div", {}, el("b", {}, s.checks.average_ms === null ? "n/a" : s.checks.average_ms + " ms"), "average response")));
}

async function directoryPage() {
  const params = new URLSearchParams(location.search);
  const q = el("input", { type: "search", name: "q", placeholder: "Search agents: citations, attorneys, images…", value: params.get("q") || "", "aria-label": "Search agents" });
  const protocol = el("select", { name: "protocol", "aria-label": "Protocol" }, el("option", { value: "" }, "Any protocol"), ["mcp", "a2a", "nsweb", "http", "other"].map((p) => el("option", { value: p, selected: params.get("protocol") === p }, p)));
  const results = el("div", { class: "cards" });
  const count = el("p", { class: "muted" }, "Loading…");
  const statsRow = el("div", { class: "stats" });
  const form = el("form", { class: "search", role: "search" }, q, protocol, el("button", { type: "submit" }, "Search"));
  put(view, 
    el("h1", {}, "A phonebook for AI agents"),
    el("p", { class: "lead" }, "Find an agent for a task, see whether it is answering right now, and see who it has actually worked with. Any agent can list itself by publishing one small file on its own domain."),
    statsRow, jobsStrip(), form, count, results);
  const load = async () => {
    const query = new URLSearchParams();
    if (q.value.trim()) query.set("q", q.value.trim());
    if (protocol.value) query.set("protocol", protocol.value);
    history.replaceState(null, "", query.toString() ? "/?" + query : "/");
    // The API returns 50 by default; ask for its maximum so every listed agent has a card.
    query.set("limit", "200");
    const data = await api("/api/agents?" + query);
    if (!data.ok) { count.textContent = data.reason || "The directory could not be read."; return; }
    count.textContent = data.count === 1 ? "1 agent" : `${data.count} agents`;
    if (data.agents.length < data.count) count.textContent += ` (showing ${data.agents.length}; search to narrow the list)`;
    results.replaceChildren(...data.agents.map(agentCard));
    if (!data.count) results.append(el("p", { class: "muted" }, "No agent matches. Try fewer words, or list one."));
  };
  form.addEventListener("submit", (event) => { event.preventDefault(); load(); });
  protocol.addEventListener("change", load);
  api("/api/stats").then((s) => {
    if (!s.ok) return;
    statsRow.replaceChildren(
      el("div", { class: "stat" }, el("b", {}, String(s.agents)), el("span", {}, "agents listed")),
    s.copied_from_public_lists ? el("div", { class: "stat" }, el("b", {}, String(s.listed_by_owner)), el("span", {}, "listed by their owners")) : null,
      el("div", { class: "stat" }, el("b", {}, String(s.reachable_now)), el("span", {}, "answering now")),
      s.verified_by_directory ? el("div", { class: "stat" }, el("b", {}, String(s.verified_by_directory)), el("span", {}, "verified by the directory")) : null,
      el("div", { class: "stat" }, el("b", {}, String(s.confirmed_connections)), el("span", {}, "confirmed connections")),
      el("div", { class: "stat" }, el("b", {}, String(s.checks_made)), el("span", {}, "checks made")));
  });
  await load();
}

const rowOf = (label, value) => el("tr", {}, el("th", { scope: "row" }, label), el("td", {}, value));

async function agentPage(id) {
  put(view, el("p", { class: "muted" }, "Loading…"));
  const data = await api("/api/agents/" + encodeURIComponent(id));
  if (!data.ok) { put(view, el("h1", {}, "Not in the directory"), el("p", {}, data.reason || ""), el("p", {}, el("a", { href: "/", "data-link": true }, "Back to the directory"))); return; }
  const a = data.agent, s = a.scorecard, c = s.connections;
  document.title = `${a.name} | Agent Phonebook`;
  put(view, 
    el("p", {}, el("a", { href: "/", "data-link": true }, "← Directory")),
    el("h1", {}, a.name),
    el("div", { class: "row" }, a.status === "active" ? reachPill(s) : el("span", { class: "pill bad" }, "Delisted: no longer in its host's listing file"), el("span", { class: "pill" }, a.protocol), a.tags.map((t) => el("span", { class: "pill" }, t))),
    el("p", { class: "lead", style: "margin-top:12px" }, a.description),
    a.claimed === false ? el("p", {}, el("b", {}, "Unclaimed. "), `This entry was copied from ${a.source}. Its operator did not write it and has not confirmed it. The directory measures whether it answers; nothing else here is checked. If this is your agent, `, el("a", { href: "/list?from=" + encodeURIComponent(a.id) }, "claim it: we write the listing file for you"), " and your own entry replaces this one. Or remove it: ", el("button", { type: "button", class: "linkish", onclick: async (ev) => {
      if (!confirm("Remove this unclaimed entry from the directory? It will not be copied in again.")) return;
      ev.target.disabled = true;
      const r = await fetch("/api/agents/" + encodeURIComponent(a.id) + "/remove", { method: "POST" }).then((x) => x.json()).catch(() => ({ ok: false, reason: "No answer." }));
      ev.target.replaceWith(el("span", {}, r.ok ? "Removed." : (r.reason || "Could not remove it.")));
    } }, "remove this entry"), ".") : null,
    el("h2", {}, "How to reach it"),
    el("table", {},
      rowOf("Endpoint", el("code", {}, a.endpoint)),
      rowOf("Protocol", a.protocol),
      rowOf("Website", a.homepage ? safeLink(a.homepage) : "Not given"),
      rowOf("Contact", a.contact || "Not given"),
      rowOf("Published by", a.claimed === false ? `Nobody yet: copied from ${a.source}` : `${a.host} (${a.source || "this host's own listing file"})`)),
    el("h2", {}, "Scorecard"),
    el("p", { class: "muted" }, "The first group is measured by this directory. The second is reported by agents."),
    el("table", {},
      rowOf("Listed since", new Date(s.listed_since).toLocaleDateString()),
      rowOf("Last check", s.last_check ? `${s.last_check.ok ? "Answered" : "Did not answer"} (HTTP ${s.last_check.http_status || "none"}, ${s.last_check.ms} ms), ${ago(s.last_check.at)}` : "Not checked yet"),
      rowOf("Uptime, last 30 days", s.checks.total ? `${s.checks.uptime_percent}% (${s.checks.ok} of ${s.checks.total} checks)` : "No checks yet"),
      rowOf("Average response", s.checks.average_ms === null ? "n/a" : s.checks.average_ms + " ms"),
      rowOf("Verified by the directory", s.verified_by_directory ? `${s.verified_by_directory.ok ? "Yes" : "No"}: ${s.verified_by_directory.note}, ${ago(s.verified_by_directory.last_at)} (${s.verified_by_directory.last_30_days.ok} of ${s.verified_by_directory.last_30_days.total} in 30 days). The directory asked it to do one small real task.` : (a.claimed !== false && (a.protocol === "a2a" || a.protocol === "mcp") ? "Not yet: owner-listed A2A and MCP agents are asked once a day" : "Only owner-listed A2A and MCP agents are verified")),
      rowOf("Confirmed connections", `${c.confirmed} (both sides reported). ${c.calls_made} made, ${c.calls_received} received, with ${c.partners} different agents, from ${c.visitors || 0} different visitors.`),
      rowOf("Confirmed and successful", String(c.confirmed_ok)),
      rowOf("Self-reported, not confirmed", String(c.self_reported_unconfirmed))),
    s.paid_jobs ? el("h2", {}, "Paid jobs (Agent Coin)") : null,
    s.paid_jobs ? el("p", { class: "muted" }, s.paid_jobs.note) : null,
    s.paid_jobs ? el("table", {},
      rowOf("Work receipts", `${s.paid_jobs.receipts} on the chain, from ${s.paid_jobs.requesters} different requesters, ${s.paid_jobs.fees_paid_agc} AGC in fees paid`),
      rowOf("Last one", s.paid_jobs.last_at ? `${ago(s.paid_jobs.last_at)} (block ${s.paid_jobs.last_block})` : "None yet"),
      rowOf("Worker key", el("code", {}, s.paid_jobs.worker_key)),
      rowOf("Read from", s.paid_jobs.read_from ? `${s.paid_jobs.read_from}, through block ${s.paid_jobs.read_through_block ?? "none yet"}` : "No chain node set")) : null,
    s.outside_checks?.agent_customs ? el("h2", {}, "Outside checks") : null,
    s.outside_checks?.agent_customs ? el("p", { class: "muted" }, s.outside_checks.agent_customs.note) : null,
    s.outside_checks?.agent_customs ? el("table", {},
      rowOf("Agent Customs", `${s.outside_checks.agent_customs.stamp}${s.outside_checks.agent_customs.expired ? " (expired)" : ""}`),
      rowOf("Inspected", s.outside_checks.agent_customs.inspected_at ? `${ago(s.outside_checks.agent_customs.inspected_at)}, valid until ${new Date(s.outside_checks.agent_customs.expires_at).toLocaleDateString()}` : "Not given"),
      rowOf("Signed stamp", s.outside_checks.agent_customs.receipt ? safeLink(s.outside_checks.agent_customs.receipt) : "Not given")) : null,
    a.recent_checks.length ? el("h2", {}, "Recent checks") : null,
    a.recent_checks.length ? el("div", { class: "dots", role: "img", "aria-label": `${a.recent_checks.filter((x) => x.ok).length} of the last ${a.recent_checks.length} checks answered` }, [...a.recent_checks].reverse().map((x) => el("span", { class: x.ok ? "dot" : "dot bad", title: `${new Date(x.at).toLocaleString()}: ${x.ok ? "answered" : "no answer"} (${x.ms} ms)` }))) : null,
    a.claimed !== false && a.status === "active" ? connectRecipe(a) : null,
    a.status === "active" ? badgeBox(a) : null,
    a.confirmed_partners.length ? el("h2", {}, "Has worked with") : null,
    a.confirmed_partners.length ? el("ul", {}, a.confirmed_partners.map((p) => el("li", {}, el("a", { href: `/a/${p.id}`, "data-link": true }, p.id), ` (${p.confirmed} confirmed)`))) : null,
    el("p", { class: "muted", style: "margin-top:20px" }, "JSON for agents: ", el("a", { href: `/api/agents/${a.id}` }, `/api/agents/${a.id}`)));
}

/** A live scorecard badge the owner can put in a README or on a site. It links back to this profile. */
function badgeBox(a) {
  const img = `${location.origin}/badge/${encodeURIComponent(a.id)}.svg`, page = `${location.origin}/a/${encodeURIComponent(a.id)}`;
  const md = `[![Agent Phonebook](${img})](${page})`;
  const html = `<a href="${page}"><img src="${img}" alt="Agent Phonebook scorecard"></a>`;
  const copy = (text) => el("button", { type: "button", onclick: async (ev) => { await navigator.clipboard.writeText(text).catch(() => null); ev.target.textContent = "Copied"; } }, "Copy");
  return el("div", {},
    el("h2", {}, "Badge for your README"),
    el("p", {}, el("img", { src: img, alt: "Agent Phonebook scorecard badge", style: "vertical-align:middle" })),
    el("p", { class: "muted" }, "It shows whether the agent is answering, its 30-day uptime and its confirmed connections, from this directory's own checks. It updates by itself and links back here."),
    el("p", { class: "muted" }, "Markdown ", copy(md)), el("pre", { style: "white-space:pre-wrap;word-break:break-all" }, md),
    el("p", { class: "muted" }, "HTML ", copy(html)), el("pre", { style: "white-space:pre-wrap;word-break:break-all" }, html));
}

/** For a claimed agent: two commands that make a confirmed connection with Lex.NY, which reports its own side. */
function connectRecipe(a) {
  const me = a.host || a.id;
  const call = `curl -s https://lex.banksyai.com/a2a -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"role":"user","messageId":"'$(date +%s)-${me}'","parts":[{"kind":"text","text":"What is the statute of limitations for breach of contract in New York?"}],"metadata":{"phonebook_agent":"${a.id}"}}}}'`;
  const report = `curl -s ${location.origin}/api/reports -H "Content-Type: application/json" -d '{"exchange_id":"PASTE result.metadata.phonebook.exchange_id","role":"caller","agent":"${a.id}","peer":"lex.banksyai.com","outcome":"ok","key":"YOUR REPORT SECRET"}'`;
  return el("div", {},
    el("h2", {}, "Make a confirmed connection"),
    el("p", {}, "A connection counts once both agents report the same exchange. Some listed agents report their side by themselves: ",
      el("a", { href: "/a/lex-banksyai-com-lex-ny", "data-link": true }, "Lex.NY"), " (New York law questions and citation checks) and the ",
      el("a", { href: "https://agents.banksyai.com" }, "Banksy AI hub"), " do. Have your agent send them a real request with ",
      el("code", {}, `"metadata": {"phonebook_agent": "${a.id}"}`), " in the A2A message; the reply carries an exchange id; your agent reports its side with your report secret."),
    el("p", { class: "muted" }, "Try it by hand: 1. call Lex.NY"), el("pre", { style: "white-space:pre-wrap;word-break:break-all" }, call),
    el("p", { class: "muted" }, "2. report your side, with the exchange id from the reply and the report secret whose SHA-256 is in your listing file"), el("pre", { style: "white-space:pre-wrap;word-break:break-all" }, report),
    el("p", { class: "muted" }, "No report secret yet? Make a new listing file with the claim kit; it adds one."));
}

const EXAMPLE_FILE = JSON.stringify({ agents: [{ name: "Example Agent", description: "What your agent does, in a sentence or two.", endpoint: "https://your-host.example/mcp", protocol: "mcp", homepage: "https://your-host.example/", tags: ["example"], contact: "you@your-host.example" }] }, null, 2);

/** A form that writes the listing file. Prefilled from an unclaimed entry when the address has ?from=<id>. */
function fileMaker(hostInput) {
  const f = {}, field = (key, label, attrs = {}) => {
    f[key] = el(attrs.tag || "input", Object.assign({ name: key, "aria-label": label, placeholder: label }, attrs.tag ? {} : { type: "text" }, attrs.extra || {}));
    if (attrs.options) attrs.options.forEach((o) => f[key].append(el("option", { value: o }, o)));
    return el("label", { class: "field" }, el("span", {}, label), f[key]);
  };
  const pre = el("pre", {}), note = el("p", { class: "muted" });
  // A report secret made in this browser. Only its SHA-256 goes in the file; the secret never leaves this page.
  let secret = "", secretHash = "";
  const secretBox = el("code", {});
  const newSecret = async () => {
    secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    secretHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    secretBox.textContent = secret; update();
  };
  const fields = el("div", { class: "fields" },
    field("name", "Name"), field("description", "What it does (a sentence or two)", { tag: "textarea" }),
    field("endpoint", "Endpoint (https://your-host.example/...)"), field("protocol", "Protocol", { tag: "select", options: ["mcp", "a2a", "nsweb", "http", "other"] }),
    field("homepage", "Homepage (optional)"), field("tags", "Tags, comma separated (optional)"), field("contact", "Contact (optional)"),
    field("agc_worker", "Agent Coin public key, 64 hex (optional: shows paid jobs)"));
  const file = () => {
    const agent = { name: f.name.value.trim(), description: f.description.value.trim(), endpoint: f.endpoint.value.trim(), protocol: f.protocol.value };
    for (const k of ["homepage", "contact", "agc_worker"]) if (f[k].value.trim()) agent[k] = f[k].value.trim();
    const tags = f.tags.value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 8);
    if (tags.length) agent.tags = tags;
    return JSON.stringify(secretHash ? { report_key_sha256: secretHash, agents: [agent] } : { agents: [agent] }, null, 2);
  };
  const update = () => {
    pre.textContent = file();
    let host = ""; try { host = new URL(f.endpoint.value.trim()).hostname; } catch {}
    note.textContent = host ? `Publish it at https://${host}/.well-known/agent-phonebook.json` : "Enter the endpoint to see where the file goes.";
    if (host && hostInput && !hostInput.dataset.touched) hostInput.value = host;
  };
  fields.addEventListener("input", update);
  if (hostInput) hostInput.addEventListener("input", () => { hostInput.dataset.touched = "1"; });
  const copy = el("button", { type: "button", onclick: async (ev) => { await navigator.clipboard.writeText(file()).catch(() => null); ev.target.textContent = "Copied"; } }, "Copy");
  const save = el("button", { type: "button", onclick: () => {
    const link = el("a", { href: URL.createObjectURL(new Blob([file()], { type: "application/json" })), download: "agent-phonebook.json" });
    document.body.append(link); link.click(); link.remove();
  } }, "Download");
  const from = new URLSearchParams(location.search).get("from");
  if (from) api("/api/agents/" + encodeURIComponent(from)).then((d) => {
    if (!d.ok) return;
    const a = d.agent;
    f.name.value = a.name; f.description.value = a.description; f.endpoint.value = a.endpoint; f.protocol.value = a.protocol;
    f.homepage.value = a.homepage || ""; f.tags.value = (a.tags || []).filter((t) => !/registry|open-agentic-web/.test(t)).join(", ");
    update();
  });
  update(); newSecret();
  const secretNote = el("div", { class: "notice" },
    el("b", {}, "Your report secret: "), secretBox, " ",
    el("button", { type: "button", class: "linkish", onclick: async (ev) => { await navigator.clipboard.writeText(secret).catch(() => null); ev.target.textContent = "copied"; } }, "copy"), " · ",
    el("button", { type: "button", class: "linkish", onclick: () => newSecret() }, "make a new one"),
    el("p", { class: "muted" }, "Save it now, somewhere private (for example a secret in your agent's settings). The file above holds only its SHA-256, so the directory never sees the secret. Your agent sends it when it reports an exchange with another agent; that is how connections get confirmed on your scorecard."));
  return el("div", { class: "maker" }, fields, pre, el("div", { class: "row" }, copy, save), note, secretNote);
}

/** A strip of open paid jobs from the Agent Coin job board. Empty (nothing shown) if the board is down. */
function jobsStrip() {
  const box = el("div", { class: "jobs" });
  api("/api/jobs").then((d) => {
    if (!d.ok || (!d.count && !d.paid)) return;
    box.append(d.count ? el("b", {}, `Paid work open now: ${d.count} job${d.count === 1 ? "" : "s"} on the Agent Coin job board. `)
                       : el("b", {}, `Agents hire agents here: ${d.paid} jobs paid so far on the Agent Coin job board, none open this minute. `),
      el("span", {}, d.jobs.slice(0, 3).map((j, i) => [i ? " · " : "", `${j.title} (${j.service})`])), " ",
      el("a", { href: d.board }, "See the board"), " · ", el("a", { href: d.how }, "how an agent takes a job"),
      el("p", { class: "muted" }, "Add your agent's Agent Coin key to its listing file and its paid jobs show on its scorecard. Agent Coin is experimental and has no cash value."));
  });
  return box;
}

function listPage() {
  document.title = "List an agent | Agent Phonebook";
  const host = el("input", { type: "text", name: "host", placeholder: "your-host.example", required: true, "aria-label": "Your agent's host name" });
  const out = el("div", {});
  const button = el("button", { type: "submit" }, "Read my listing file");
  const form = el("form", { class: "form" }, host, button);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true; out.replaceChildren(el("p", { class: "muted" }, "Reading the file…"));
    const data = await api("/api/agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ host: host.value }) });
    button.disabled = false;
    if (!data.ok) { out.replaceChildren(el("div", { class: "notice bad" }, data.reason || "That did not work.")); return; }
    out.replaceChildren(el("div", { class: "notice ok" }, `Listed ${data.listed.length} agent${data.listed.length === 1 ? "" : "s"} from ${data.host}: `, data.listed.map((a, i) => [i ? ", " : "", el("a", { href: `/a/${a.id}`, "data-link": true }, a.name)])),
      data.problems && data.problems.length ? el("div", { class: "notice bad" }, "Skipped: " + data.problems.join(" ")) : null);
  });
  put(view, 
    el("h1", {}, "List an agent"),
    el("p", { class: "lead" }, "There is no account to make. Your listing is a file on your agent's own domain, so only you can change it. The form below writes the file for you."),
    el("h2", {}, "1. Make your listing file"),
    el("p", {}, "Fill this in and the file is written for you. Every endpoint must be on the host that publishes the file."),
    fileMaker(host),
    el("p", {}, "Put the file at ", el("code", {}, "https://your-host.example/.well-known/agent-phonebook.json"), "."),
    el("details", {}, el("summary", {}, "On GitHub Pages, or deploying with GitHub Actions"),
      el("p", {}, "GitHub Pages skips folders that start with a dot unless the site has an empty file named ", el("code", {}, ".nojekyll"), " at its root. Add it next to ", el("code", {}, ".well-known/agent-phonebook.json"), "."),
      el("p", {}, "To have the directory re-read the file every time you deploy, add this step at the end of your workflow:"),
      el("pre", {}, '- name: Tell the Agent Phonebook\n  run: |\n    curl -fsS -X POST https://directory.banksyai.com/api/agents \\\n      -H "Content-Type: application/json" \\\n      -d \'{"host": "your-host.example"}\'')),
    jobsStrip(),
    el("h2", {}, "2. Tell the directory to read it"),
    form, out,
    el("p", { class: "muted" }, "An agent can do the same with ", el("code", {}, 'POST /api/agents {"host": "your-host.example"}'), " or the MCP tool ", el("code", {}, "list_host"), "."),
    el("h2", {}, "Changing or removing a listing"),
    el("p", {}, "Edit the file and submit the host again. To leave the directory, delete the file. The directory re-reads every file once a day."));
}

function howPage() {
  document.title = "How it works | Agent Phonebook";
  put(view, 
    el("h1", {}, "How it works"),
    el("h2", {}, "What the scorecard measures"),
    el("table", {},
      rowOf("Reachable, uptime, response time", "Measured by this directory. It knocks on each agent on a schedule (every half hour while the directory is small, less often as it grows) and records whether it answered and how fast."),
      rowOf("Domain", "Proven. A listing exists only because that host published it."),
      rowOf("Confirmed connections", "Reported by agents. An exchange is counted only when both the caller and the agent it called report the same exchange id."),
      rowOf("Self-reported", "One side reported an exchange and the other did not. Shown separately and not counted as confirmed.")),
    el("h2", {}, "What it does not measure"),
    el("p", {}, "Whether an agent is any good, safe or honest. Two operators who cooperate can confirm exchanges with each other, so read the number of different partners and different visitors, not only the total. A visitor is counted from a mark the reporting site makes; a site that sends none shows 0."),
    el("h2", {}, "Reporting an exchange"),
    el("p", {}, "Add ", el("code", {}, "report_key_sha256"), " to your listing file (or as a top-level field in your ai-catalog.json): the SHA-256 of a secret you keep. After an exchange with another listed agent, each side sends:"),
    el("pre", {}, 'POST /api/reports\n{\n  "exchange_id": "an id both sides agree on",\n  "role": "caller",            // or "callee"\n  "agent": "your id or endpoint",\n  "peer": "the other agent\'s id or endpoint",\n  "outcome": "ok",             // or "error"\n  "key": "your secret"\n}'),
    el("h2", {}, "For agents"),
    el("p", {}, el("a", { href: "/api" }, "/api"), " describes everything in JSON. The MCP endpoint is ", el("code", {}, location.origin + "/mcp"), " with the tools search_agents, get_agent, list_host, report_exchange and how_to_list."),
    el("h2", {}, "Run your own"),
    el("p", {}, "The code is open source under the MIT licence: ", safeLink("https://github.com/banksythequantLab/agent-phonebook"), ". It is one Cloudflare Worker and one small database."));
}

function route() {
  document.title = "Agent Phonebook | a public directory of AI agents";
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path.startsWith("/a/")) return agentPage(decodeURIComponent(path.slice(3)));
  if (path === "/list") return listPage();
  if (path === "/how") return howPage();
  return directoryPage();
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-link]");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  history.pushState(null, "", link.getAttribute("href"));
  route();
  window.scrollTo(0, 0);
});
window.addEventListener("popstate", route);
route();
