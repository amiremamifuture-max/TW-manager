import hashlib
import hmac
import json
from datetime import UTC, datetime
from urllib.parse import parse_qsl
from fastapi import HTTPException, Request, status
from .config import settings

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _is_local_request(request: Request) -> bool:
    client_host = request.client.host if request.client else ""
    url_host = request.url.hostname or ""
    return client_host in _LOOPBACK_HOSTS and url_host in _LOOPBACK_HOSTS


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
    now = datetime.now(UTC)
    if (now - auth_date).total_seconds() > 86400:
        raise ValueError("Expired Telegram authentication")
    if (auth_date - now).total_seconds() > 300:
        raise ValueError("Invalid Telegram authentication time")
    if not isinstance(user, dict) or not isinstance(user.get("id"), int) or isinstance(user.get("id"), bool):
        raise ValueError("Invalid Telegram user")
    return user


async def current_telegram_user(request: Request) -> dict:
    # Local browser preview: only when DEV_USER_ID is set, only on loopback, and
    # never when an initData header is present (real Telegram auth always wins).
    init_data = (request.headers.get("X-Telegram-Init-Data") or "").strip()
    if not init_data and settings().dev_user_id and _is_local_request(request):
        return {"id": settings().dev_user_id, "first_name": "Preview", "username": "local_preview"}
    try:
        return telegram_user(init_data)
    except ValueError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
