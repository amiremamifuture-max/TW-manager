import hashlib
import hmac
from urllib.parse import urlencode
import pytest
from app.auth import telegram_user
from app.config import settings


def signed(token: str) -> str:
    values = {"auth_date": "4102444800", "query_id": "x", "user": '{"id":42,"first_name":"A"}'}
    check = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    values["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(values)


def test_rejects_bad_signature(monkeypatch):
    monkeypatch.setenv("BOT_TOKEN", "secret")
    settings.cache_clear()
    try:
        with pytest.raises(ValueError, match="Invalid Telegram signature"):
            telegram_user("auth_date=1&hash=nope")
    finally:
        settings.cache_clear()
