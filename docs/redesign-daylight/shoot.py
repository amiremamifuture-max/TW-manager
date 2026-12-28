"""Drive headless Chrome over CDP to screenshot the Daylight UI in real states.

Usage: python docs/redesign-daylight/shoot.py [only_name ...]
Requires the API on :8000 (dev_redesign.db, DEV_USER_ID=10001) and Vite on :5173.
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request

from websockets.sync.client import connect

URL = "http://localhost:5173/"
API = "http://127.0.0.1:8000"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
PORT = 9333
PROFILE = os.path.join(tempfile.gettempdir(), "twm-daylight-chrome")
os.makedirs(OUT, exist_ok=True)
ONLY = set(sys.argv[1:])


def api(method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode()
        return json.loads(raw) if raw else None


def settings(**patch):
    base = {"language": "fa", "theme": "light", "timezone": "Asia/Tehran", "calendar": "jalali", "notifications_enabled": True}
    base.update(patch)
    api("PATCH", "/api/settings", base)


class CDP:
    def __init__(self, ws_url: str):
        self.ws = connect(ws_url, max_size=80 * 1024 * 1024)
        self.n = 0

    def send(self, method: str, params: dict | None = None):
        self.n += 1
        my = self.n
        self.ws.send(json.dumps({"id": my, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == my:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def js(self, expr: str):
        r = self.send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        if r.get("exceptionDetails"):
            raise RuntimeError(f"js error: {r['exceptionDetails']} :: {expr[:120]}")
        return r.get("result", {}).get("value")


def launch() -> CDP:
    shutil.rmtree(PROFILE, ignore_errors=True)
    proc = subprocess.Popen([
        CHROME, "--headless=new", f"--remote-debugging-port={PORT}", f"--user-data-dir={PROFILE}",
        "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
        "--force-color-profile=srgb", "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=2) as res:
                targets = json.loads(res.read().decode())
            page = next(t for t in targets if t.get("type") == "page")
            c = CDP(page["webSocketDebuggerUrl"])
            c.send("Page.enable")
            c.send("Runtime.enable")
            c.send("Page.addScriptToEvaluateOnNewDocument", {"source": "window.__errs=[];window.addEventListener('error',e=>window.__errs.push(String(e.message)));window.addEventListener('unhandledrejection',e=>window.__errs.push(String(e.reason)));"})
            return c
        except Exception:
            time.sleep(0.5)
    raise RuntimeError("chrome did not start")


def viewport(c: CDP, w: int, h: int, mobile: bool, dsf: float = 2):
    c.send("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": dsf, "mobile": mobile})


def wait_ready(c: CDP, timeout: float = 15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            ok = c.js("document.readyState==='complete' && !!document.querySelector('.app') && !document.querySelector('.spinner')")
            if ok:
                time.sleep(0.45)
                return
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError("page not ready")


def load(c: CDP, onboarded: bool = True):
    c.send("Page.navigate", {"url": URL})
    wait_ready(c)
    if onboarded:
        cur = c.js("localStorage.getItem('twm_onboarded')")
        if cur != "1":
            c.js("localStorage.setItem('twm_onboarded','1')")
            c.send("Page.reload", {"ignoreCache": False})
            time.sleep(0.8)
            wait_ready(c)


def reload(c: CDP):
    c.send("Page.reload", {"ignoreCache": False})
    time.sleep(0.8)
    wait_ready(c)


def click_text(c: CDP, selector: str, text: str):
    ok = c.js(f"(()=>{{const el=[...document.querySelectorAll({json.dumps(selector)})].find(e=>e.textContent.includes({json.dumps(text)}));if(el){{el.click();return true}}return false}})()")
    if not ok:
        raise RuntimeError(f"no {selector} with text {text!r}")
    time.sleep(0.6)


def click(c: CDP, selector: str, index: int = 0):
    ok = c.js(f"(()=>{{const el=document.querySelectorAll({json.dumps(selector)})[{index}];if(el){{el.click();return true}}return false}})()")
    if not ok:
        raise RuntimeError(f"no element {selector}[{index}]")
    time.sleep(0.6)


def shot(c: CDP, name: str, full: bool = False):
    if name in ONLY or not ONLY:
        params = {"format": "png"}
        if full:
            m = c.send("Page.getLayoutMetrics")
            size = m.get("cssContentSize") or m["contentSize"]
            params["captureBeyondViewport"] = True
            params["clip"] = {"x": 0, "y": 0, "width": size["width"], "height": size["height"], "scale": 1}
        data = c.send("Page.captureScreenshot", params)["data"]
        path = os.path.join(OUT, name + ".png")
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        print("saved", name, os.path.getsize(path))
    errs = c.js("JSON.stringify(window.__errs||[])")
    if errs and errs != "[]":
        print("  JS errors on", name, errs)


def top(c: CDP):
    c.js("window.scrollTo(0,0); document.querySelector('.app-main')?.scrollTo?.(0,0);")
    time.sleep(0.2)


def run(c: CDP):
    mobile = (390, 844, True, 2.0)
    desktop = (1280, 900, False, 1.0)

    # --- Persian light, mobile
    settings()
    viewport(c, *mobile)
    load(c)
    top(c)
    shot(c, "01-fa-day-top")
    shot(c, "02-fa-day-full", full=True)

    # table expanded (it is selected by default; toggle off and on again)
    click(c, ".table-row", 0)
    time.sleep(0.5)
    click(c, ".table-row", 0)
    time.sleep(1.0)
    shot(c, "03-fa-table-full", full=True)

    # sections drawer open
    c.js("[...document.querySelectorAll('details.disc')].find(d=>d.textContent.includes('بخش‌ها'))?.querySelector('summary')?.click()")
    time.sleep(0.6)
    shot(c, "04-fa-drawer-sections", full=True)
    c.js("[...document.querySelectorAll('details.disc')].find(d=>d.textContent.includes('بخش‌ها'))?.querySelector('summary')?.click()")

    # week / month
    click_text(c, ".seg button", "هفته")
    shot(c, "05-fa-week")
    click_text(c, ".seg button", "ماه")
    shot(c, "06-fa-month")

    # quick add sheet
    click_text(c, ".seg button", "روز")
    top(c)
    click(c, ".top-actions .round-add")
    shot(c, "07-fa-quick-sheet")
    click(c, ".sheet-head .iconbtn")

    # team
    top(c)
    click_text(c, "nav.dock button", "تیم")
    time.sleep(0.5)
    top(c)
    shot(c, "08-fa-team-top")
    shot(c, "09-fa-team-full", full=True)
    c.js("[...document.querySelectorAll('details.disc')].find(d=>d.textContent.includes('اعضا و نقش‌ها'))?.querySelector('summary')?.click()")
    time.sleep(0.6)
    shot(c, "09b-fa-team-members-open", full=True)
    c.js("[...document.querySelectorAll('details.disc')].find(d=>d.textContent.includes('اعضا و نقش‌ها'))?.querySelector('summary')?.click()")

    # reminders
    top(c)
    click_text(c, "nav.dock button", "یادآور")
    shot(c, "10-fa-reminders")
    shot(c, "11-fa-reminders-full", full=True)

    # support
    top(c)
    click_text(c, "nav.dock button", "حمایت")
    shot(c, "12-fa-support-full", full=True)

    # settings sheet
    top(c)
    click(c, ".top-actions .iconbtn")
    shot(c, "13-fa-settings-sheet")
    click(c, ".sheet-head .iconbtn")

    # --- dark theme
    settings(theme="dark")
    reload(c)
    top(c)
    shot(c, "14-fa-dark-day-top")
    shot(c, "15-fa-dark-day-full", full=True)
    click_text(c, "nav.dock button", "تیم")
    time.sleep(0.5)
    shot(c, "16-fa-dark-team-top")
    shot(c, "17-fa-dark-team-full", full=True)

    # --- English light, gregorian
    settings(theme="light", language="en", calendar="gregorian")
    reload(c)
    top(c)
    shot(c, "18-en-day-top")
    shot(c, "19-en-day-full", full=True)
    click_text(c, "nav.dock button", "Team")
    time.sleep(0.5)
    shot(c, "20-en-team-full", full=True)

    # --- onboarding (fresh), Persian
    settings(language="fa", theme="light", calendar="jalali")
    c.js("localStorage.removeItem('twm_onboarded')")
    reload(c)
    shot(c, "21-onboarding-fa")
    c.js("localStorage.setItem('twm_onboarded','1')")

    # --- member role view of the team tab (privacy)
    db = sqlite3.connect("dev_redesign.db", timeout=10)
    db.execute("UPDATE group_members SET role='member' WHERE group_id=1 AND user_id=10001")
    db.commit()
    settings(language="fa", theme="light", calendar="jalali")
    reload(c)
    click_text(c, "nav.dock button", "تیم")
    time.sleep(0.6)
    shot(c, "22-fa-team-member-full", full=True)
    db.execute("UPDATE group_members SET role='owner' WHERE group_id=1 AND user_id=10001")
    db.commit()

    # --- no-group state (temporarily remove the preview user's membership, then restore it)
    row = db.execute("SELECT group_id, user_id, role, joined_at FROM group_members WHERE group_id=1 AND user_id=10001").fetchone()
    db.execute("DELETE FROM group_members WHERE group_id=1 AND user_id=10001")
    db.commit()
    reload(c)
    click_text(c, "nav.dock button", "تیم")
    time.sleep(0.6)
    shot(c, "28-fa-team-nogroup")
    click_text(c, ".hero-empty .choice-row button", "ساخت گروه")
    shot(c, "29-fa-team-nogroup-form")
    db.execute("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)", row)
    db.commit()
    db.close()

    # --- desktop
    viewport(c, *desktop)
    settings(language="fa", theme="light", calendar="jalali")
    reload(c)
    top(c)
    shot(c, "23-desktop-fa-day")
    click_text(c, "nav.dock button", "تیم")
    time.sleep(0.6)
    top(c)
    shot(c, "24-desktop-fa-team")
    click_text(c, "nav.dock button", "یادآور")
    top(c)
    shot(c, "25-desktop-fa-reminders")

    # leave the preview in a friendly state for manual inspection
    settings(language="fa", theme="light", calendar="jalali")
    print("done")


def run_e2e(c: CDP):
    """Real interaction check: add a task from an empty timeline hour, edit it, delete it."""
    settings()
    viewport(c, 390, 844, True, 2.0)
    load(c)
    top(c)
    title = "تست افزودن از خط زمان"
    # Click the 12:00 slot on the timeline.
    # Slots start at 07:00, so index 5 is the 12:00 hour.
    ok = c.js("(()=>{const s=document.querySelectorAll('.tl-slot')[5];if(s){s.click();return true}return false})()")
    assert ok, "12:00 slot not found"
    time.sleep(0.6)
    time_val = c.js("document.querySelector('.sheet input[type=time]')?.value")
    date_val = c.js("document.querySelector('.sheet input[type=date]')?.value")
    print("e2e: slot opened sheet with", date_val, time_val)
    assert time_val == "12:00", f"sheet time prefilled wrong: {time_val}"
    c.js(f"""(()=>{{
      const input=document.querySelector('.sheet input:not([type])');
      const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      setter.call(input,{json.dumps(title)}); input.dispatchEvent(new Event('input',{{bubbles:true}}));
    }})()""")
    time.sleep(0.3)
    click_text(c, ".sheet-actions .btn", "ذخیرهٔ کار")
    time.sleep(1.4)
    has = c.js(f"[...document.querySelectorAll('.tl-block')].some(b=>b.textContent.includes({json.dumps(title)}))")
    print("e2e: created block visible on timeline:", has)
    assert has, "created todo block missing"
    shot(c, "26-after-add")
    # Open the new block -> edit sheet -> delete.
    c.js(f"[...document.querySelectorAll('.tl-block')].find(b=>b.textContent.includes({json.dumps(title)}))?.click()")
    time.sleep(0.6)
    heading = c.js("document.querySelector('#quick-title')?.textContent")
    print("e2e: edit sheet heading:", heading)
    assert "ویرایش" in heading, "edit sheet did not open"
    click_text(c, ".sheet-actions .btn", "حذف")
    time.sleep(1.4)
    gone = c.js(f"![...document.querySelectorAll('.tl-block')].some(b=>b.textContent.includes({json.dumps(title)}))")
    print("e2e: deleted block gone:", gone)
    assert gone, "todo was not deleted"
    shot(c, "27-after-delete")
    errs = c.js("JSON.stringify(window.__errs||[])")
    print("e2e JS errors:", errs)


if __name__ == "__main__":
    chrome = launch()
    try:
        if os.environ.get("E2E"):
            run_e2e(chrome)
        else:
            run(chrome)
    finally:
        try:
            chrome.send("Browser.close")
        except Exception:
            pass
