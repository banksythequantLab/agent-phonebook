"""Probe agents whose directory verification failed, with A2A request variants, to see which failures are ours.
Read-only: sends the same harmless check message the directory sends. Prints a short line per variant."""
import json, sys, uuid, urllib.request, urllib.error

DB_JSON = r"D:\agentic-web\_scratch_2026-11-30\pb\verify_fail_eps.json"
TEXT = "Automated check from the Agent Phonebook (https://directory.banksyai.com): in one sentence, what can you do? No action is needed."

def post(url, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
        headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                 "User-Agent": "AgentPhonebook/1 (+https://directory.banksyai.com)"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read(1500).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read(600).decode("utf-8", "replace")
    except Exception as e:
        return 0, repr(e)[:200]

def variants():
    mid = str(uuid.uuid4())
    yield "v03 message/send", {"jsonrpc": "2.0", "id": 1, "method": "message/send", "params": {"message": {"role": "user", "messageId": mid, "kind": "message", "parts": [{"kind": "text", "text": TEXT}]}}}
    yield "v02 parts type", {"jsonrpc": "2.0", "id": 2, "method": "message/send", "params": {"message": {"role": "user", "messageId": mid, "parts": [{"type": "text", "text": TEXT}]}}}
    yield "tasks/send", {"jsonrpc": "2.0", "id": 3, "method": "tasks/send", "params": {"id": mid, "message": {"role": "user", "parts": [{"type": "text", "text": TEXT}]}}}
    yield "SendMessage v1", {"jsonrpc": "2.0", "id": 4, "method": "SendMessage", "params": {"message": {"role": "ROLE_USER", "messageId": mid, "parts": [{"text": TEXT}]}}}

rows = json.load(open(DB_JSON, encoding="utf-8-sig"))[0]["results"]
for a in rows:
    print(f"\n== {a['id']}  {a['endpoint']}  ({a['verified_note']})")
    for name, body in variants():
        st, txt = post(a["endpoint"], body)
        print(f"  [{name}] HTTP {st}: {' '.join(txt.split())[:260]}")
