"""Viewport close-up screenshot of one region. Usage: python zoom.py <name> <contains-text> [setup-js] [theme]"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shoot  # noqa: E402

name, needle = sys.argv[1], sys.argv[2]
setup = sys.argv[3] if len(sys.argv) > 3 else ""
theme = sys.argv[4] if len(sys.argv) > 4 else "light"
shoot.ONLY = set()
shoot.settings(theme=theme)
c = shoot.launch()
try:
    shoot.viewport(c, 390, 844, True, 2.0)
    shoot.load(c)
    if setup:
        c.js(setup)
        time.sleep(0.9)
    found = c.js(f"""(()=>{{
      const els=[...document.querySelectorAll('section, .card, .rem-day, details, .view-head, .stack > div')];
      const el=els.find(e=>e.textContent.includes({json.dumps(needle)}));
      if(!el) return false; el.scrollIntoView({{block:'start'}}); window.scrollBy(0,-70); return true;
    }})()""")
    time.sleep(0.4)
    print("scrolled:", found)
    path = os.path.join(shoot.OUT, name + ".png")
    import base64
    data = c.send("Page.captureScreenshot", {"format": "png"})["data"]
    open(path, "wb").write(base64.b64decode(data))
    print("saved", name)
    print("errs", c.js("JSON.stringify(window.__errs||[])"))
finally:
    try:
        c.send("Browser.close")
    except Exception:
        pass
