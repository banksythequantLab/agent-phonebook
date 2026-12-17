"""Let hosts listed through an AI Catalog report exchanges: accept a top-level report_key_sha256 in ai-catalog.json."""
import pathlib
p = pathlib.Path(r"D:\agent-phonebook\src\worker.js")
s = p.read_text(encoding="utf-8")
old1 = " * :return: {ok, agents, reportKey: null, problems, source} or {ok: false, reason}.\n */\nasync function readStandardFiles(host) {\n  const found = [], problems = [];\n  let source = null;\n"
new1 = (" * An AI Catalog may carry a top-level report_key_sha256 (64 hex characters), as a listing file can, so its host can\n"
        " * report exchanges without publishing a second file. Agent cards cannot carry one.\n"
        " *\n * :return: {ok, agents, reportKey, problems, source} or {ok: false, reason}.\n */\nasync function readStandardFiles(host) {\n"
        "  const found = [], problems = [];\n  let source = null, reportKey = null;\n")
assert old1 in s
s = s.replace(old1, new1, 1)
old2 = "    source = `its host's AI Catalog (${CATALOG_PATH})`;\n"
new2 = ("    source = `its host's AI Catalog (${CATALOG_PATH})`;\n"
        "    if (/^[a-f0-9]{64}$/.test(String(catalog.report_key_sha256 || \"\"))) reportKey = catalog.report_key_sha256;\n")
assert old2 in s
s = s.replace(old2, new2, 1)
old3 = "  return { ok: true, agents, reportKey: null, problems, source };\n}"
assert s.count(old3) == 1
s = s.replace(old3, "  return { ok: true, agents, reportKey: found.length && source === `its host's AI Catalog (${CATALOG_PATH})` ? reportKey : null, problems, source };\n}", 1)
p.write_text(s, encoding="utf-8")
print("patched")
