from __future__ import annotations
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from aiogram import Bot, Dispatcher
from aiogram.filters import Command, CommandStart
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, LabeledPrice, Message, PreCheckoutQuery, Update, WebAppInfo
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from app.access import AccessError, join_by_token
from app.config import settings
from app.database import SessionLocal
from app.i18n import t
from app.models import GroupMember, Payment, Reminder, Todo, User, UserSettings

dp = Dispatcher()


def lang_of(user: User | None) -> str:
    return user.settings.language if user and user.settings else "en"


async def get_user(db, user_id: int) -> User | None:
    return await db.scalar(select(User).options(selectinload(User.settings)).where(User.id == user_id))


async def ensure_user(db, from_user) -> tuple[User, bool]:
    user = await get_user(db, from_user.id)
    if user:
        return user, False
    user = User(id=from_user.id, username=from_user.username, first_name=from_user.first_name or "")
    user.settings = UserSettings()
    db.add(user)
    await db.commit()
    return await get_user(db, from_user.id), True


def lang_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="English", callback_data="language:en"), InlineKeyboardButton(text="فارسی", callback_data="language:fa")]])


def theme_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="Light", callback_data="theme:light"), InlineKeyboardButton(text="Dark", callback_data="theme:dark")]])


def menu_keyboard(lang: str) -> InlineKeyboardMarkup | None:
    url = settings().webapp_url
    if not url.startswith("https://"):
        return None
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=t(lang, "open_app"), web_app=WebAppInfo(url=url))]])


async def send_menu(bot: Bot, chat_id: int, lang: str):
    kb = menu_keyboard(lang)
    await bot.send_message(chat_id, t(lang, "open_workspace"), reply_markup=kb)


@dp.message(CommandStart())
async def start(message: Message, bot: Bot):
    async with SessionLocal() as db:
        user, created = await ensure_user(db, message.from_user)
        lang = lang_of(user)
        arg = (message.text or "").split(maxsplit=1)
        if len(arg) == 2 and arg[1].startswith("join_"):
            token = arg[1][5:]
            try:
                group = await join_by_token(db, token, message.from_user.id)
                await db.commit()
                await message.answer(t(lang, "joined_group").format(name=group.name))
            except AccessError as exc:
                await message.answer(t(lang, "invite_invalid").format(reason=str(exc)))
            return
        if created:
            await message.answer(t(lang, "choose_language"), reply_markup=lang_keyboard())
            return
    await send_menu(bot, message.chat.id, lang)


@dp.callback_query(lambda c: c.data and c.data.startswith("language:"))
async def set_language(callback: CallbackQuery):
    lang = (callback.data or "").split(":", 1)[1]
    if lang not in {"en", "fa"}:
        await callback.answer("Invalid", show_alert=True); return
    async with SessionLocal() as db:
        user, _ = await ensure_user(db, callback.from_user)
        user.settings.language = lang
        await db.commit()
    await callback.message.edit_text(t(lang, "choose_theme"), reply_markup=theme_keyboard())
    await callback.answer()


@dp.callback_query(lambda c: c.data and c.data.startswith("theme:"))
async def set_theme(callback: CallbackQuery, bot: Bot):
    theme = (callback.data or "").split(":", 1)[1]
    if theme not in {"light", "dark"}:
        await callback.answer("Invalid", show_alert=True); return
    async with SessionLocal() as db:
        user, _ = await ensure_user(db, callback.from_user)
        user.settings.theme = theme
        await db.commit()
        lang = lang_of(user)
    await callback.message.edit_text(t(lang, "setup_complete"))
    await send_menu(bot, callback.message.chat.id, lang)
    await callback.answer()


@dp.message(Command("menu", "help", "todo", "remind"))
async def commands(message: Message, bot: Bot):
    async with SessionLocal() as db:
        user, _ = await ensure_user(db, message.from_user)
        lang = lang_of(user)
        cmd = (message.text or "").split(maxsplit=1)[0].lstrip("/")
        if cmd == "help":
            await message.answer(t(lang, "help_text"))
            return
        if cmd == "todo":
            rows = (await db.scalars(select(Todo).where(Todo.user_id == user.id, Todo.status == "open").order_by(Todo.due_at, Todo.id))).all()
            if not rows:
                await message.answer(t(lang, "todo_empty")); return
            text = "\n".join(f"• {x.title}" + (f" — {x.due_at:%Y-%m-%d}" if x.due_at else "") for x in rows[:20])
            await message.answer(t(lang, "todo_list").format(items=text)); return
        if cmd == "remind":
            rest = (message.text or "").split(maxsplit=1)
            if len(rest) < 2 or "|" not in rest[1]:
                await message.answer(t(lang, "remind_usage")); return
            text, when = [part.strip() for part in rest[1].split("|", 1)]
            if not text:
                await message.answer(t(lang, "remind_usage")); return
            try:
                naive = datetime.strptime(when, "%Y-%m-%d %H:%M")
                try:
                    from zoneinfo import ZoneInfo
                    zone = ZoneInfo(user.settings.timezone or "UTC")
                except Exception:
                    zone = timezone.utc
                due = naive.replace(tzinfo=zone).astimezone(timezone.utc)
            except ValueError:
                await message.answer(t(lang, "remind_bad_date")); return
            db.add(Reminder(user_id=user.id, text=text, due_at=due, timezone=user.settings.timezone, status="scheduled"))
            await db.commit()
            await message.answer(t(lang, "remind_created"))
            return
    await send_menu(bot, message.chat.id, lang)


@dp.callback_query(lambda c: c.data and c.data.startswith("reminder:"))
async def reminder_action(callback: CallbackQuery, bot: Bot):
    parts = (callback.data or "").split(":")
    if len(parts) != 3:
        await callback.answer(); return
    action, raw_id = parts[1], parts[2]
    try:
        reminder_id = int(raw_id)
    except ValueError:
        await callback.answer("Invalid", show_alert=True); return
    async with SessionLocal() as db:
        reminder = await db.get(Reminder, reminder_id)
        user, _ = await ensure_user(db, callback.from_user)
        lang = lang_of(user)
        allowed = bool(reminder) and reminder.user_id == callback.from_user.id
        if reminder and not allowed:
            if reminder.target_user_id == callback.from_user.id:
                allowed = True
            elif reminder.group_id and reminder.target_user_id is None:
                member = await db.scalar(select(GroupMember).where(GroupMember.group_id == reminder.group_id, GroupMember.user_id == callback.from_user.id))
                allowed = member is not None
        if not reminder or not allowed:
            await callback.answer(t(lang, "not_found"), show_alert=True); return
        if action == "done":
            reminder.status = "done"
            await db.commit()
            await callback.message.edit_text(t(lang, "reminder_done"))
        elif action == "snooze":
            reminder.due_at = datetime.now(timezone.utc) + timedelta(minutes=10)
            reminder.status = "scheduled"
            await db.commit()
            await callback.message.edit_text(t(lang, "reminder_snoozed"))
        await callback.answer()


@dp.callback_query(lambda c: c.data and c.data.startswith("todo:"))
async def todo_action(callback: CallbackQuery):
    parts = (callback.data or "").split(":")
    if len(parts) != 3 or parts[1] != "done":
        await callback.answer(); return
    try:
        todo_id = int(parts[2])
    except ValueError:
        await callback.answer("Invalid", show_alert=True); return
    async with SessionLocal() as db:
        todo = await db.get(Todo, todo_id)
        user, _ = await ensure_user(db, callback.from_user)
        lang = lang_of(user)
        if not todo or todo.user_id != callback.from_user.id:
            await callback.answer(t(lang, "not_found"), show_alert=True); return
        todo.status = "done"
        await db.commit()
        await callback.message.edit_text(f"✅ {todo.title} — {t(lang, 'reminder_done')}")
    await callback.answer()


@dp.pre_checkout_query()
async def pre_checkout(query: PreCheckoutQuery):
    # Only approve invoices this bot created for a support payment in Stars.
    amount = query.total_amount
    ok = (
        query.currency == "XTR"
        and isinstance(query.invoice_payload, str)
        and query.invoice_payload.startswith("support:")
        and isinstance(amount, int)
        and 1 <= amount <= 100000
    )
    if ok:
        await query.answer(ok=True)
    else:
        await query.answer(ok=False, error_message="This invoice is not valid.")


@dp.message(lambda m: m.successful_payment is not None)
async def successful_payment(message: Message):
    payment = message.successful_payment
    async with SessionLocal() as db:
        user, _ = await ensure_user(db, message.from_user)
        existing = await db.scalar(select(Payment).where(Payment.telegram_charge_id == payment.telegram_payment_charge_id))
        if not existing:
            db.add(Payment(user_id=user.id, amount_stars=payment.total_amount, currency=payment.currency, telegram_charge_id=payment.telegram_payment_charge_id, payload=payment.invoice_payload or "", status="paid"))
            user.settings.supporter_badge = True
            await db.commit()
        lang = lang_of(user)
    await message.answer(t(lang, "thanks_support"))


def build_dispatcher() -> Dispatcher:
    return dp


async def feed(update_data: dict, token: str):
    bot = Bot(token)
    try:
        await dp.feed_update(bot, Update.model_validate(update_data))
    finally:
        await bot.session.close()
