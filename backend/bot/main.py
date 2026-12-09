from __future__ import annotations

import asyncio
import logging

from aiogram import Bot

from app.config import settings
from app.database import engine
from app.models import Base
from bot import build_dispatcher


async def run() -> None:
    cfg = settings()
    if not cfg.bot_token:
        raise SystemExit("BOT_TOKEN is not configured")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    bot = Bot(cfg.bot_token)
    dp = build_dispatcher()
    try:
        await dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types())
    finally:
        await bot.session.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    asyncio.run(run())


if __name__ == "__main__":
    main()
