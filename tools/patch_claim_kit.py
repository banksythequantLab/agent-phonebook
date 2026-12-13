"""One-off patch (Dec 10 2026): the claim kit. /list writes the listing file for you (prefilled from an
unclaimed entry with /list?from=<id>), with copy and download buttons and a GitHub Pages / Actions recipe."""
a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()


def rep(old, new):
    global s
    assert s.count(old) == 1, old[:70]
    s = s.replace(old, new)


rep('''    el("h2", {}, "1. Publish this file"),
    el("p", {}, "Put it at ", el("code", {}, "https://your-host.example/.well-known/agent-phonebook.json"), ". Every endpoint must be on that same host. Protocol is one of mcp, a2a, nsweb, http or other."),
    el("pre", {}, EXAMPLE_FILE),''', '''    el("h2", {}, "1. Make your listing file"),
    el("p", {}, "Fill this in and the file is written for you. Every endpoint must be on the host that publishes the file."),
    fileMaker(host),
    el("p", {}, "Put the file at ", el("code", {}, "https://your-host.example/.well-known/agent-phonebook.json"), "."),
    el("details", {}, el("summary", {}, "On GitHub Pages, or deploying with GitHub Actions"),
      el("p", {}, "GitHub Pages skips folders that start with a dot unless the site has an empty file named ", el("code", {}, ".nojekyll"), " at its root. Add it next to ", el("code", {}, ".well-known/agent-phonebook.json"), "."),
      el("p", {}, "To have the directory re-read the file every time you deploy, add this step at the end of your workflow:"),
      el("pre", {}, '- name: Tell the Agent Phonebook\\n  run: |\\n    curl -fsS -X POST https://directory.banksyai.com/api/agents \\\\\\n      -H "Content-Type: application/json" \\\\\\n      -d \\'{"host": "your-host.example"}\\'')),''')

rep('''function listPage() {''', '''/** A form that writes the listing file. Prefilled from an unclaimed entry when the address has ?from=<id>. */
function fileMaker(hostInput) {
  const f = {}, field = (key, label, attrs = {}) => {
    f[key] = el(attrs.tag || "input", Object.assign({ name: key, "aria-label": label, placeholder: label }, attrs.tag ? {} : { type: "text" }, attrs.extra || {}));
    if (attrs.options) attrs.options.forEach((o) => f[key].append(el("option", { value: o }, o)));
    return el("label", { class: "field" }, el("span", {}, label), f[key]);
  };
  const pre = el("pre", {}), note = el("p", { class: "muted" });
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
    return JSON.stringify({ agents: [agent] }, null, 2);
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
  update();
  return el("div", { class: "maker" }, fields, pre, el("div", { class: "row" }, copy, save), note);
}

function listPage() {''')

rep('''el("a", { href: "/list", "data-link": true }, "publish a listing file"), " and your own entry replaces this one.''',
    '''el("a", { href: "/list?from=" + encodeURIComponent(a.id) }, "claim it: we write the listing file for you"), " and your own entry replaces this one.''')
open(a, "w", encoding="utf-8", newline="\n").write(s)

c = r"D:\agent-phonebook\public\style.css"
open(c, "a", encoding="utf-8").write('''
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin:12px 0}
.field{display:flex;flex-direction:column;gap:4px;font-size:.9rem}
.field input,.field select,.field textarea{font:inherit;padding:8px;border:1px solid #d6d3d1;border-radius:8px}
.field textarea{min-height:64px}
.maker pre{white-space:pre-wrap}
''')
print("patched")
