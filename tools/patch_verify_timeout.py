"""Verification waits 30 s, not 15: agents that answer with a language model often need 10 to 30 s (the poets' A2A took 19.7 s)."""
p = r"D:\agent-phonebook\src\worker.js"
s = open(p, encoding="utf-8").read()
for old, new in [
    ('body: JSON.stringify(body) }, 15000);', 'body: JSON.stringify(body) }, VERIFY_TIMEOUT_MS);'),
    ('} catch (error) { ok = false; note = "no answer within 15 s"; }', '} catch (error) { ok = false; note = `no answer within ${VERIFY_TIMEOUT_MS / 1000} s`; }'),
    ('const VERIFY_EVERY_S = 86400;', 'const VERIFY_EVERY_S = 86400;\nconst VERIFY_TIMEOUT_MS = 30000;   // agents that answer with a language model often need 10 to 30 s'),
]:
    assert s.count(old) == 1, old[:60]
    s = s.replace(old, new)
open(p, "w", encoding="utf-8").write(s)
print("patched")
