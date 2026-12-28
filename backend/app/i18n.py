from __future__ import annotations

STRINGS = {
    "en": {
        "choose_language": "Choose your language / زبان را انتخاب کنید",
        "choose_theme": "Choose your theme",
        "setup_complete": "Setup complete. Use /menu to open the app.",
        "open_app": "Open Time & Work Manager",
        "open_workspace": "Open your workspace",
        "help_text": "/menu open the Mini App\n/todo list open tasks\n/remind <text> | YYYY-MM-DD HH:MM create a reminder\nEverything else is in the Mini App.",
        "todo_empty": "No open tasks.",
        "todo_list": "Open tasks:\n{items}",
        "remind_usage": "Usage: /remind Buy milk | 2026-01-01 09:00",
        "remind_bad_date": "Use date format YYYY-MM-DD HH:MM in your profile timezone.",
        "remind_created": "Reminder scheduled.",
        "reminder_done": "Marked done.",
        "reminder_snoozed": "Snoozed for 10 minutes.",
        "not_found": "Not found.",
        "thanks_support": "Thank you for supporting the bot!",
        "joined_group": "You joined {name}.",
        "invite_invalid": "Invite invalid: {reason}",
        "reminder_title": "Reminder",
        "open_in_app": "Open in app",
        "done": "Done",
        "snooze": "Snooze 10 min",
    },
    "fa": {
        "choose_language": "زبان خود را انتخاب کنید / Choose your language",
        "choose_theme": "پوسته را انتخاب کنید",
        "setup_complete": "تنظیمات کامل شد. برای باز کردن برنامه /menu را بزنید.",
        "open_app": "باز کردن مدیر زمان و کار",
        "open_workspace": "فضای کاری خود را باز کنید",
        "help_text": "/menu باز کردن مینی‌اپ\n/todo لیست کارهای باز\n/remind متن | YYYY-MM-DD HH:MM ساخت یادآور\nبقیه موارد در مینی‌اپ است.",
        "todo_empty": "کار باز ندارید.",
        "todo_list": "کارهای باز:\n{items}",
        "remind_usage": "استفاده: /remind خرید شیر | 2026-01-01 09:00",
        "remind_bad_date": "تاریخ را به شکل YYYY-MM-DD HH:MM و در منطقه زمانی حساب خود وارد کنید.",
        "remind_created": "یادآور ثبت شد.",
        "reminder_done": "انجام شد.",
        "reminder_snoozed": "۱۰ دقیقه به تعویق افتاد.",
        "not_found": "پیدا نشد.",
        "thanks_support": "از حمایت شما سپاسگزاریم!",
        "joined_group": "به {name} پیوستید.",
        "invite_invalid": "لینک دعوت معتبر نیست: {reason}",
        "reminder_title": "یادآور",
        "open_in_app": "باز کردن در برنامه",
        "done": "انجام شد",
        "snooze": "۱۰ دقیقه تعویق",
    },
}


def t(lang: str, key: str) -> str:
    return STRINGS.get(lang, STRINGS["en"]).get(key, STRINGS["en"].get(key, key))
