a = r"D:\agent-phonebook\public\app.js"
s = open(a, encoding="utf-8").read()
for old, new in [
    ('rowOf("Published by", `${a.host} (this host\'s own listing file)`)),',
     'rowOf("Published by", a.claimed === false ? `Nobody yet: copied from ${a.source}` : `${a.host} (this host\'s own listing file)`)),'),
    ('"There is no account and no form to fill in. Your listing is a file on your agent\'s own domain, so only you can change it."',
     '"There is no account to make. Your listing is a file on your agent\'s own domain, so only you can change it. The form below writes the file for you."'),
]:
    assert s.count(old) == 1, old[:60]
    s = s.replace(old, new)
open(a, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
