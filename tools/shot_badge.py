import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 900}, device_scale_factor=1.5)
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("https://directory.banksyai.com/a/img-banksyai-com-banksy-ai-image-maker", wait_until="networkidle")
    time.sleep(2)
    h = pg.locator("h2", has_text="Badge for your README")
    h.scroll_into_view_if_needed(); pg.evaluate("window.scrollBy(0, -20)"); time.sleep(1)
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_badge.png")
    pg.goto("https://directory.banksyai.com/badge/agent-atlas-phi-vercel-app-agent-atlas.svg?v=3")
    pg.screenshot(path=r"D:\agent-phonebook\tools\shot_badge_red.png", clip={"x": 0, "y": 0, "width": 400, "height": 40})
    print("page errors:", errs)
    b.close()
