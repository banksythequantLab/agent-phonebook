import json, sys, urllib.request
from playwright.sync_api import sync_playwright
d = json.loads(urllib.request.urlopen(urllib.request.Request("https://directory.banksyai.com/api/agents?limit=200", headers={"user-agent": "phonebook-check"})).read())
uid = next(a["id"] for a in d["agents"] if a["claimed"] is False)
print("unclaimed:", uid)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 1500})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("https://directory.banksyai.com/list?from=" + uid, wait_until="networkidle"); pg.wait_for_timeout(1500)
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_list.png", full_page=True)
    pg.goto("https://directory.banksyai.com/a/" + uid, wait_until="networkidle"); pg.wait_for_timeout(1500)
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_profile.png")
    pg.goto("https://directory.banksyai.com/", wait_until="networkidle"); pg.wait_for_timeout(2000)
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_home.png")
    print("errors:", errs)
    b.close()
