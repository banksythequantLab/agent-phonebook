"""Claim kit makes a report secret (browser-side) and puts its SHA-256 in the file; claimed profiles get a
'make a confirmed connection' recipe that calls Lex.NY (which reports its own side) and then reports the caller side."""
p = r"D:\agent-phonebook\public\app.js"
s = open(p, encoding="utf-8").read()

def sub(old, new, count=1):
    global s
    assert s.count(old) == count, (old[:60], s.count(old))
    s = s.replace(old, new)

# 1. claim kit: secret + hash
sub('''  const pre = el("pre", {}), note = el("p", { class: "muted" });''',
'''  const pre = el("pre", {}), note = el("p", { class: "muted" });
  // A report secret made in this browser. Only its SHA-256 goes in the file; the secret never leaves this page.
  let secret = "", secretHash = "";
  const secretBox = el("code", {});
  const newSecret = async () => {
    secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    secretHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    secretBox.textContent = secret; update();
  };''')
sub('''    return JSON.stringify({ agents: [agent] }, null, 2);
  };''',
'''    return JSON.stringify(secretHash ? { report_key_sha256: secretHash, agents: [agent] } : { agents: [agent] }, null, 2);
  };''')
sub('''  update();
  return el("div", { class: "maker" }, fields, pre, el("div", { class: "row" }, copy, save), note);''',
'''  update(); newSecret();
  const secretNote = el("div", { class: "notice" },
    el("b", {}, "Your report secret: "), secretBox, " ",
    el("button", { type: "button", class: "linkish", onclick: async (ev) => { await navigator.clipboard.writeText(secret).catch(() => null); ev.target.textContent = "copied"; } }, "copy"), " · ",
    el("button", { type: "button", class: "linkish", onclick: () => newSecret() }, "make a new one"),
    el("p", { class: "muted" }, "Save it now, somewhere private (for example a secret in your agent's settings). The file above holds only its SHA-256, so the directory never sees the secret. Your agent sends it when it reports an exchange with another agent; that is how connections get confirmed on your scorecard."));
  return el("div", { class: "maker" }, fields, pre, el("div", { class: "row" }, copy, save), note, secretNote);''')

# 2. profile: recipe for claimed agents
sub('''    a.confirmed_partners.length ? el("h2", {}, "Has worked with") : null,''',
'''    a.claimed !== false && a.status === "active" ? connectRecipe(a) : null,
    a.confirmed_partners.length ? el("h2", {}, "Has worked with") : null,''')
sub('''const EXAMPLE_FILE = ''',
'''/** For a claimed agent: two commands that make a confirmed connection with Lex.NY, which reports its own side. */
function connectRecipe(a) {
  const me = a.host || a.id;
  const call = `curl -s https://lex.banksyai.com/a2a -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"role":"user","messageId":"'$(date +%s)-${me}'","parts":[{"kind":"text","text":"What is the statute of limitations for breach of contract in New York?"}],"metadata":{"phonebook_agent":"${a.id}"}}}}'`;
  const report = `curl -s ${location.origin}/api/reports -H "Content-Type: application/json" -d '{"exchange_id":"PASTE result.metadata.phonebook.exchange_id","role":"caller","agent":"${a.id}","peer":"lex.banksyai.com","outcome":"ok","key":"YOUR REPORT SECRET"}'`;
  return el("div", {},
    el("h2", {}, "Make a confirmed connection"),
    el("p", {}, "A connection counts once both agents report the same exchange. Some listed agents report their side by themselves: ",
      el("a", { href: "/a/lex-banksyai-com" }, "Lex.NY"), " (New York law questions and citation checks) and the ",
      el("a", { href: "https://agents.banksyai.com" }, "Banksy AI hub"), " do. Have your agent send them a real request with ",
      el("code", {}, `"metadata": {"phonebook_agent": "${a.id}"}`), " in the A2A message; the reply carries an exchange id; your agent reports its side with your report secret."),
    el("p", { class: "muted" }, "Try it by hand: 1. call Lex.NY"), el("pre", {}, call),
    el("p", { class: "muted" }, "2. report your side, with the exchange id from the reply and the report secret whose SHA-256 is in your listing file"), el("pre", {}, report),
    el("p", { class: "muted" }, "No report secret yet? Make a new listing file with the claim kit; it adds one."));
}

const EXAMPLE_FILE = ''')
open(p, "w", encoding="utf-8").write(s)
print("patched", len(s))
