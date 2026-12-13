"""Scorecard badge: /badge/{id}.svg (cached 15 min) + a copy-paste box on each profile."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
def sub(src, old, new):
    assert src.count(old) == 1, old[:70]
    return src.replace(old, new)

s = sub(s, '''/** Answer a GET from the edge cache''', '''/** A small SVG badge for an agent's README or site: answering now, 30-day uptime, confirmed connections.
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
  if (s.checks && s.checks.uptime_percent != null) parts.push(`${s.checks.uptime_percent}% up`);
  parts.push(`${s.connections.confirmed} confirmed`);
  const color = s.reachable_now === true ? "#2e7d32" : s.reachable_now === false ? "#b23b3b" : "#777";
  return new Response(badgeSvg("agent phonebook", parts.join(" \\u00b7 "), color), { status: 200, headers });
}

/** Answer a GET from the edge cache''')

s = sub(s, '''      if (path === "/api") return json(about(env));''', '''      if (path === "/api") return json(about(env));
      if (path.startsWith("/badge/") && path.endsWith(".svg")) return cached(request, 900, () => badge(env, decodeURIComponent(path.slice(7, -4))));''')
open(p, "w", encoding="utf-8").write(s)

a = r"D:\agent-phonebook\public\app.js"
t = open(a, encoding="utf-8").read()
t = sub(t, '''    a.claimed !== false && a.status === "active" ? connectRecipe(a) : null,''',
'''    a.claimed !== false && a.status === "active" ? connectRecipe(a) : null,
    a.status === "active" ? badgeBox(a) : null,''')
t = sub(t, '''/** For a claimed agent: two commands''', '''/** A live scorecard badge the owner can put in a README or on a site. It links back to this profile. */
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

/** For a claimed agent: two commands''')
open(a, "w", encoding="utf-8").write(t)
print("patched")
