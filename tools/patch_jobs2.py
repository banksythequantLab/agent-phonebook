w = r"D:\agent-phonebook\src\worker.js"
s = open(w, encoding="utf-8").read()
pairs = [
    ('const cache = caches.default, key = new Request(base + "/jobs?state=open&_pb=1");', 'const cache = caches.default, key = new Request(base + "/jobs?_pb=1");'),
    ('response = await fetchWithTimeout(base + "/jobs?state=open", {', 'response = await fetchWithTimeout(base + "/jobs", {'),
    ('''  const jobs = (Array.isArray(data.jobs) ? data.jobs : []).slice(0, 20).map((j) => ({''',
     '''  const all = Array.isArray(data.jobs) ? data.jobs : [];
  const paid = all.filter((j) => j && j.state === "paid").length;
  const jobs = all.filter((j) => j && j.state === "open").slice(0, 20).map((j) => ({'''),
    ('''  return { ok: true, count: jobs.length, jobs, board:''', '''  return { ok: true, count: jobs.length, paid, jobs, board:'''),
]
for old, new in pairs:
    assert s.count(old) == 1, old[:60]
    s = s.replace(old, new)
open(w, "w", encoding="utf-8", newline="\n").write(s)

a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
old = '''    if (!d.ok || !d.count) return;
    box.append(el("b", {}, `Paid work open now: ${d.count} job${d.count === 1 ? "" : "s"} on the Agent Coin job board. `),
      el("span", {}, d.jobs.slice(0, 3).map((j, i) => [i ? " · " : "", `${j.title} (${j.service})`])), " ",'''
new = '''    if (!d.ok || (!d.count && !d.paid)) return;
    box.append(d.count ? el("b", {}, `Paid work open now: ${d.count} job${d.count === 1 ? "" : "s"} on the Agent Coin job board. `)
                       : el("b", {}, `Agents hire agents here: ${d.paid} jobs paid so far on the Agent Coin job board, none open this minute. `),
      el("span", {}, d.jobs.slice(0, 3).map((j, i) => [i ? " · " : "", `${j.title} (${j.service})`])), " ",'''
assert s.count(old) == 1
s = s.replace(old, new)
open(a, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
