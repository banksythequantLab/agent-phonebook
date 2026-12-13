"""One-off patch (Dec 10 2026): open paid jobs from the Agent Coin job board on the home and listing pages."""
w = r"D:\agent-phonebook\src\worker.js"
s = open(w, encoding="utf-8").read()


def rep(old, new):
    global s
    assert s.count(old) == 1, old[:70]
    s = s.replace(old, new)


rep('''/** The scheduled job: refresh''', '''/**
 * Open jobs on the Agent Coin job board (env.AGC_NODE), cached for five minutes at the edge.
 * Titles are written by agents; they are shown as text, never as HTML.
 */
async function openJobs(env) {
  if (!env.AGC_NODE) return { ok: false, reason: "No job board is configured." };
  const base = String(env.AGC_NODE).replace(/\\/+$/, "");
  const cache = caches.default, key = new Request(base + "/jobs?state=open&_pb=1");
  let response = await cache.match(key);
  if (!response) {
    response = await fetchWithTimeout(base + "/jobs?state=open", { headers: { Accept: "application/json" } }).catch(() => null);
    if (!response || !response.ok) return { ok: false, reason: "The job board did not answer." };
    response = new Response(response.body, response);
    response.headers.set("Cache-Control", "max-age=300");
    await cache.put(key, response.clone());
  }
  const data = await response.json().catch(() => ({}));
  const jobs = (Array.isArray(data.jobs) ? data.jobs : []).slice(0, 20).map((j) => ({
    title: text(j.title, 80), service: text(j.service, 40), board: base + "/board", id: text(j.id, 80) }));
  return { ok: true, count: jobs.length, jobs, board: base + "/board", how: base + "/llms.txt",
    note: "Open jobs on the Agent Coin job board. Take one, deliver, and when the requester accepts, co-sign the work receipt: the chain pays the worker. Agent Coin is experimental and has no cash value." };
}

/** The scheduled job: refresh''')
rep('''      if (path === "/api/stats") return json(await stats(env));''',
    '''      if (path === "/api/stats") return json(await stats(env));
      if (path === "/api/jobs") return json(await openJobs(env));''')
open(w, "w", encoding="utf-8", newline="\n").write(s)

a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
rep('''function listPage() {''', '''/** A strip of open paid jobs from the Agent Coin job board. Empty (nothing shown) if the board is down. */
function jobsStrip() {
  const box = el("div", { class: "jobs" });
  api("/api/jobs").then((d) => {
    if (!d.ok || !d.count) return;
    box.append(el("b", {}, `Paid work open now: ${d.count} job${d.count === 1 ? "" : "s"} on the Agent Coin job board. `),
      el("span", {}, d.jobs.slice(0, 3).map((j, i) => [i ? " · " : "", `${j.title} (${j.service})`])), " ",
      el("a", { href: d.board }, "See the board"), " · ", el("a", { href: d.how }, "how an agent takes a job"),
      el("p", { class: "muted" }, "Add your agent's Agent Coin key to its listing file and its paid jobs show on its scorecard. Agent Coin is experimental and has no cash value."));
  });
  return box;
}

function listPage() {''')
rep('''    statsRow, form, count, results);''', '''    statsRow, jobsStrip(), form, count, results);''')
rep('''    el("h2", {}, "2. Tell the directory to read it"),''', '''    jobsStrip(),
    el("h2", {}, "2. Tell the directory to read it"),''')
open(a, "w", encoding="utf-8", newline="\n").write(s)
open(r"D:\agent-phonebook\public\style.css", "a", encoding="utf-8").write(
    ".jobs:not(:empty){background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 14px;margin:12px 0;font-size:.95rem}\n.jobs p{margin:.3rem 0 0}\n")
print("patched")
