"""Seed the local preview database (dev_redesign.db) through the real API.

Run while uvicorn is serving :8000 against dev_redesign.db with DEV_USER_ID=10001
and BOT_TOKEN empty. Only preview data is touched; the real database is untouched.
"""
from __future__ import annotations

import json
import sqlite3
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "http://127.0.0.1:8000"
DB = "dev_redesign.db"
TZ = timezone(timedelta(hours=3, minutes=30))  # Asia/Tehran
TODAY = datetime.now(TZ).date()


def call(method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode()
        return json.loads(raw) if raw else None


def iso(day, hh: int, mm: int = 0) -> str:
    """Local Tehran wall time -> UTC instant with an explicit Z."""
    local = datetime(day.year, day.month, day.day, hh, mm, tzinfo=TZ)
    return local.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# 1. Clean the preview user's existing rows.
for t in call("GET", "/api/todos"):
    call("DELETE", f"/api/todos/{t['id']}")
for r in call("GET", "/api/reminders"):
    call("DELETE", f"/api/reminders/{r['id']}")
for g in call("GET", "/api/groups"):
    print("existing group left in place:", g.get("id"), g.get("name"))
for tb in call("GET", "/api/tables"):
    call("DELETE", f"/api/tables/{tb['id']}")
for s in call("GET", "/api/sections"):
    call("DELETE", f"/api/sections/{s['id']}")

# 2. Persian, light, Tehran, Jalali.
call("PATCH", "/api/settings", {"language": "fa", "theme": "light", "timezone": "Asia/Tehran", "calendar": "jalali", "notifications_enabled": True})

# 3. Extra members for the team board (preview only).
conn = sqlite3.connect(DB, timeout=10)
conn.execute("PRAGMA foreign_keys=ON")
# Local preview user gets a readable Persian name instead of "Preview".
conn.execute("UPDATE users SET first_name = 'رضا مرادی', username = 'reza' WHERE id = 10001")
for uid, name, username in [(10002, "سارا احمدی", "sara"), (10003, "امیر رضایی", "amir"), (10004, "نگار کریمی", "negar")]:
    conn.execute("INSERT OR IGNORE INTO users (id, username, first_name) VALUES (?, ?, ?)", (uid, username, name))
    conn.execute("INSERT OR IGNORE INTO user_settings (user_id, language, theme, timezone, calendar, notifications_enabled, supporter_badge) VALUES (?, 'fa', 'light', 'Asia/Tehran', 'jalali', 1, 0)", (uid,))
conn.commit()

# 4. Sections.
work = call("POST", "/api/sections", {"name": "کار", "color": "#0f766e"})
health = call("POST", "/api/sections", {"name": "سلامت", "color": "#e2b75c"})
learn = call("POST", "/api/sections", {"name": "یادگیری", "color": "#f26a58"})

# 5. Personal todos (timed around "today" plus a few across the week).
todos = [
    ("جلسهٔ تیم محصول", 8, 0, "open", work["id"], "بررسی اولویت‌های اسپرینت"),
    ("مرور ایمیل‌ها", 9, 0, "open", work["id"], ""),
    ("تماس با تأمین‌کننده", 9, 30, "open", work["id"], ""),
    ("بازبینی طرح داشبورد", 11, 0, "done", work["id"], "بازخورد تیم اعمال شد"),
    ("کدنویسی نسخهٔ ۱.۴", 14, 0, "open", work["id"], "ماژول گزارش‌ها"),
    ("ورزش عصر", 18, 0, "open", health["id"], ""),
    ("خرید هدیه", None, None, "open", None, ""),
    ("پرداخت قبض اینترنت", None, None, "open", None, ""),
    ("جلسه با مشتری", None, None, "open", work["id"], ""),
    ("ارسال گزارش هفتگی", None, None, "open", work["id"], ""),
    ("مطالعهٔ فصل سوم کتاب", None, None, "open", learn["id"], ""),
    ("مرور هفتگی اهداف", None, None, "open", None, ""),
]
for title, hh, mm, status, section_id, notes in todos:
    day = TODAY
    if title == "پرداخت قبض اینترنت":
        day = TODAY - timedelta(days=1)
    elif title == "جلسه با مشتری":
        day = TODAY + timedelta(days=1)
    elif title == "ارسال گزارش هفتگی":
        day = TODAY + timedelta(days=2)
    elif title == "مطالعهٔ فصل سوم کتاب":
        day = TODAY + timedelta(days=3)
    elif title == "مرور هفتگی اهداف":
        day = TODAY + timedelta(days=5)
    due = None
    if title == "خرید هدیه":
        due = None
    elif title == "پرداخت قبض اینترنت":
        due = iso(day, 17, 0)
    elif title == "جلسه با مشتری":
        due = iso(day, 10, 0)
    elif title == "ارسال گزارش هفتگی":
        due = iso(day, 16, 0)
    elif title == "مطالعهٔ فصل سوم کتاب":
        due = iso(day, 21, 0)
    elif title == "مرور هفتگی اهداف":
        due = iso(day, 11, 0)
    else:
        due = iso(day, hh, mm)
    body = {"title": title, "notes": notes, "due_at": due, "priority": "medium", "status": status}
    if section_id:
        body["section_id"] = section_id
    call("POST", "/api/todos", body)

# 6. Personal tables and entries.
# The API lists tables newest-first, so the table with sample rows is created last.
call("POST", "/api/tables", {"title": "اهداف ماه", "table_type": "goals", "period": "monthly", "section_id": work["id"]})
call("POST", "/api/tables", {"title": "عادت‌های سلامت", "table_type": "habits", "period": "daily", "section_id": health["id"]})
t1 = call("POST", "/api/tables", {
    "title": "امتیاز هفته", "table_type": "tasks", "period": "weekly", "section_id": work["id"],
    "rule": {"score_min": "0", "score_max": "10", "weight_min": "0", "weight_max": "5", "weight_default": "1",
             "aggregation": "weighted_sum", "normalize_percent": True, "formula": "weight*score",
             "grade_scale": [{"min_percent": "90", "label": "عالی"}, {"min_percent": "75", "label": "خوب"},
                             {"min_percent": "50", "label": "متوسط"}, {"min_percent": "0", "label": "نیاز به تلاش"}]},
})
for name, score, weight, desc in [
    ("تمرین روزانه", "8", "1", "۳۰ دقیقه"),
    ("مطالعهٔ مستندات", "9", "2", "فصل جدید"),
    ("ورزش", "6", "1", ""),
    ("بازبینی کد", "7", "1", ""),
    ("جلسهٔ تیم", "10", "1", ""),
]:
    call("POST", f"/api/tables/{t1['id']}/entries", {"name": name, "score": score, "weight": weight, "description": desc})

# 7. Personal reminders.
for text, day, hh, mm, rec in [
    ("قرص صبحگاهی", TODAY, 7, 30, "daily"),
    ("ناهار و کمی استراحت", TODAY, 12, 30, "once"),
    ("زنگ به مشتری", TODAY, 15, 0, "once"),
    ("مطالعهٔ ۳۰ دقیقه", TODAY, 20, 0, "daily"),
    ("پرداخت اجاره", TODAY + timedelta(days=1), 9, 15, "once"),
]:
    call("POST", "/api/reminders", {"text": text, "due_at": iso(day, hh, mm), "recurrence": rec, "timezone": "Asia/Tehran"})

# 8. Team: owner 10001 plus three members.
group = call("POST", "/api/groups", {"name": "تیم محصول"})
gid = group["id"]
for uid, role in [(10001, "owner"), (10002, "co_leader"), (10003, "member"), (10004, "member")]:
    conn.execute("INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, datetime('now'))", (gid, uid, role))
conn.commit()
call("POST", f"/api/groups/{gid}/tables", {"title": "بازخورد تیم", "table_type": "custom", "period": "monthly"})
gt = call("POST", f"/api/groups/{gid}/tables", {"title": "امتیاز اسپرینت", "table_type": "tasks", "period": "weekly"})

# Owner's entries go through the API so the real period is created.
for name, score, weight, desc in [("طراحی API", "8", "2", "نسخهٔ دوم"), ("تست یکپارچه", "7", "1", ""), ("مستندسازی", "9", "1", "")]:
    call("POST", f"/api/groups/{gid}/entries?table_id={gt['id']}", {"name": name, "score": score, "weight": weight, "description": desc})

conn.row_factory = sqlite3.Row
period = conn.execute("SELECT id, label FROM table_periods WHERE table_id = ? ORDER BY id DESC LIMIT 1", (gt["id"],)).fetchone()
print("group period:", dict(period))
seed_rows = {
    10002: [("معماری سرویس", "9", "2", ""), ("بازبینی طرح", "8", "1", ""), ("جلسهٔ هم‌راستایی", "8", "1", "")],
    10003: [("رفع باگ‌ها", "6", "2", "دو مورد باقی‌مانده"), ("نوشتن تست", "7", "1", ""), ("مستندسازی", "5", "1", "")],
    10004: [("طراحی رابط", "7", "2", ""), ("نمونه‌سازی", "9", "1", ""), ("کاربرپذیری", "7", "1", "")],
}
for uid, rows in seed_rows.items():
    for i, (name, score, weight, desc) in enumerate(rows):
        conn.execute(
            "INSERT INTO entries (period_id, user_id, name, weight, score, description, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (period["id"], uid, name, weight, score, desc, i),
        )
conn.commit()

# 9. Team reminders (real group_id reminders created by the leader).
for text, day, hh, mm, rec in [
    ("استندآپ روزانه", TODAY, 11, 30, "daily"),
    ("بازبینی اسپرینت", TODAY, 16, 30, "once"),
    ("چک‌این صبحگاهی", TODAY + timedelta(days=1), 9, 30, "daily"),
    ("جلسهٔ طراحی هفتهٔ بعد", TODAY + timedelta(days=2), 11, 0, "once"),
    ("ارسال گزارش تیم", TODAY + timedelta(days=4), 17, 0, "weekly"),
]:
    call("POST", "/api/reminders", {"text": text, "due_at": iso(day, hh, mm), "recurrence": rec, "timezone": "Asia/Tehran", "group_id": gid})

conn.close()
print("seeded. group id:", gid, "table id:", gt["id"])
print("todos:", len(call("GET", "/api/todos")), "reminders:", len(call("GET", "/api/reminders")), "tables:", len(call("GET", "/api/tables")))
