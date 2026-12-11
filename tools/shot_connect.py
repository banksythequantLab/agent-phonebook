import json, urllib.request
from playwright.sync_api import sync_playwright
d = json.loads(urllib.request.urlopen(urllib.request.Request("https://directory.banksyai.com/api/agents?limit=200", headers={"user-agent": "phonebook-check"})).read())
uid = next(a["id"] for a in d["agents"] if a["claimed"] is False)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 1400})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("https://directory.banksyai.com/list?from=" + uid, wait_until="networkidle"); pg.wait_for_timeout(1500)
    pre = pg.locator("pre").first.inner_text()
    print("FILE STARTS:", pre[:120].replace("\n", " "))
    pg.locator(".maker").screenshot(path=r"D:\agent-phonebook\tools\shot_kit_secret.png")
    pg.goto("https://directory.banksyai.com/a/img-banksyai-com-banksy-ai-image-maker", wait_until="networkidle"); pg.wait_for_timeout(1500)
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_connect.png", full_page=True)
    print("recipe shown:", pg.get_by_text("Make a confirmed connection").count())
    print("errors:", errs)
    b.close()

