import hashlib
import hmac
import json
from datetime import UTC, datetime
from urllib.parse import parse_qsl
from fastapi import HTTPException, Request, status
from .config import settings


def telegram_user(init_data: str) -> dict:
    values = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = values.pop("hash", None)
    if not received_hash or not settings().bot_token:
        raise ValueError("Missing Telegram authentication")
    data_check = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
    secret = hmac.new(b"WebAppData", settings().bot_token.encode(), hashlib.sha256).digest()
    expected_hash = hmac.new(secret, data_check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_hash, received_hash):
        raise ValueError("Invalid Telegram signature")
    try:
        auth_date = datetime.fromtimestamp(int(values["auth_date"]), UTC)
        user = json.loads(values["user"])
    except (KeyError, ValueError, json.JSONDecodeError) as exc:
        raise ValueError("Malformed Telegram authentication") from exc
    if (datetime.now(UTC) - auth_date).total_seconds() > 86400:
        raise ValueError("Expired Telegram authentication")
    if not isinstance(user.get("id"), int):
        raise ValueError("Invalid Telegram user")
    return user


async def current_telegram_user(request: Request) -> dict:
    try:
        return telegram_user(request.headers.get("X-Telegram-Init-Data", ""))
    except ValueError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
