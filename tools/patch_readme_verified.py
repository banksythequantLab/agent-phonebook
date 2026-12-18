import pathlib
p = pathlib.Path(r"D:\agent-phonebook\README.md")
s = p.read_text(encoding="utf-8")
old = "| `GET /api/agents?q=&protocol=&tag=&limit=` | Search and list, with scorecards. Every word of `q` must match the name, description, tags or host |"
new = ("| `GET /api/agents?q=&protocol=&tag=&verified=&limit=` | Search and list, with scorecards. Every word of `q` must match the name, description, tags or host. "
       "`verified=1` keeps only agents the directory saw doing real work in the last two days. Owner listings come first, verified ones first among them |")
assert old in s
p.write_text(s.replace(old, new, 1), encoding="utf-8")
print("ok")
