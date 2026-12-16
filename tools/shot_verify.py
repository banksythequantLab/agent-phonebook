import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 900}, device_scale_factor=1.25)
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("https://directory.banksyai.com/a/cite-nota-lawyer-legal-cite-checker-mcp?z=%d" % time.time(), wait_until="networkidle")
    time.sleep(2)
    pg.locator("th", has_text="Verified by the directory").scroll_into_view_if_needed()
    pg.evaluate("window.scrollBy(0, -200)"); time.sleep(0.5)
    pg.screenshot(path=r"D:\agentic-web\_scratch_2026-11-30\pb\shots\shot_verify.png")
    print("page errors:", errs)
    b.close()
