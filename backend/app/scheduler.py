from __future__ import annotations
import asyncio
from datetime import datetime, timezone
from aiogram import Bot
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from .config import settings
from .database import SessionLocal
from .i18n import t
from .models import GroupMember, Reminder, User
from .services import next_due

_task: asyncio.Task | None = None
_scheduler = None


async def deliver_due() -> None:
    token = settings().bot_token
    if not token:
        return
    bot = Bot(token)
    try:
        async with SessionLocal() as db:
            now = datetime.now(timezone.utc)
            rows = (await db.scalars(select(Reminder).where(Reminder.status == "scheduled", Reminder.due_at <= now, Reminder.attempts < 5).order_by(Reminder.due_at).limit(50))).all()
            for reminder in rows:
                creator = await db.scalar(select(User).options(selectinload(User.settings)).where(User.id == reminder.user_id))
                lang = creator.settings.language if creator and creator.settings else "en"
                recipients: list[int] = []
                if reminder.group_id:
                    if reminder.target_user_id:
                        recipients = [reminder.target_user_id]
                    else:
                        recipients = list((await db.scalars(select(GroupMember.user_id).where(GroupMember.group_id == reminder.group_id))).all())
                else:
                    recipients = [reminder.target_user_id or reminder.user_id]
                buttons = [[InlineKeyboardButton(text=t(lang, "done"), callback_data=f"reminder:done:{reminder.id}"), InlineKeyboardButton(text=t(lang, "snooze"), callback_data=f"reminder:snooze:{reminder.id}")]]
                if settings().webapp_url.startswith("https://"):
                    buttons.append([InlineKeyboardButton(text=t(lang, "open_in_app"), web_app=WebAppInfo(url=settings().webapp_url))])
                markup = InlineKeyboardMarkup(inline_keyboard=buttons)
                sent = 0
                errors = []
                for chat_id in dict.fromkeys(recipients):
                    try:
                        await bot.send_message(chat_id, f"⏰ {reminder.text}", reply_markup=markup)
                        sent += 1
                    except Exception as exc:
                        errors.append(str(exc))
                if sent:
                    reminder.last_sent_at = now
                    reminder.attempts = 0
                    reminder.last_error = ""
                    following = next_due(reminder.due_at, reminder.recurrence)
                    if following:
                        reminder.due_at = following
                        reminder.status = "scheduled"
                    else:
                        reminder.status = "sent"
                else:
                    reminder.attempts += 1
                    reminder.last_error = "; ".join(errors)[:500]
                    if reminder.attempts >= 5:
                        reminder.status = "failed"
            await db.commit()
    finally:
        await bot.session.close()


async def _loop():
    while True:
        try:
            await deliver_due()
        except Exception:
            pass
        await asyncio.sleep(60)


def start_scheduler():
    global _task, _scheduler
    if not settings().bot_token:
        return
    try:
        from apscheduler.schedulers.asyncio import AsyncIOScheduler
        _scheduler = AsyncIOScheduler()
        _scheduler.add_job(deliver_due, "interval", seconds=60, id="deliver_reminders", replace_existing=True)
        _scheduler.start()
        return
    except ImportError:
        pass
    if _task is None or _task.done():
        _task = asyncio.create_task(_loop())


async def stop_scheduler():
    global _scheduler, _task
    if _scheduler:
        _scheduler.shutdown(wait=False)
        _scheduler = None
    if _task:
        _task.cancel()
        try:
            await _task
        except asyncio.CancelledError:
            pass
        _task = None
