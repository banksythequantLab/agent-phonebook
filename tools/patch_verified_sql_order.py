"""The first page of an unfiltered list is cut in SQL before the JS sort, so verified agents must also rank in SQL."""
import pathlib
p = pathlib.Path(r"D:\agent-phonebook\src\worker.js")
s = p.read_text(encoding="utf-8")
old = "ORDER BY claimed DESC, last_ok DESC, listed_at, name"
assert s.count(old) == 2
s = s.replace(old, "ORDER BY claimed DESC, COALESCE(verified_ok, 0) DESC, last_ok DESC, listed_at, name")
p.write_text(s, encoding="utf-8")
print("patched")
