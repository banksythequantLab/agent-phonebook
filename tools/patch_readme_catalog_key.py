import pathlib
p = pathlib.Path(r"D:\agent-phonebook\README.md")
s = p.read_text(encoding="utf-8")
old = "Pick a secret, put its SHA-256 (hex) in your listing file as `report_key_sha256`, and POST your host again."
new = ("Pick a secret, put its SHA-256 (hex) in your listing file as `report_key_sha256`, and POST your host again. "
       "If your host is listed through its AI Catalog (`/.well-known/ai-catalog.json`) instead, a top-level `report_key_sha256` "
       "in that catalog works the same way; an agent card on its own cannot carry one.")
assert old in s
p.write_text(s.replace(old, new, 1), encoding="utf-8")
a = pathlib.Path(r"D:\agent-phonebook\public\app.js")
t = a.read_text(encoding="utf-8")
old2 = '" to your listing file: the SHA-256 of a secret you keep. After an exchange with another listed agent, each side sends:"'
new2 = '" to your listing file (or as a top-level field in your ai-catalog.json): the SHA-256 of a secret you keep. After an exchange with another listed agent, each side sends:"'
assert old2 in t
a.write_text(t.replace(old2, new2, 1), encoding="utf-8")
print("ok")
