from __future__ import annotations
import pytest
import httpx
from fastapi import Request
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.auth import current_telegram_user
from app.config import settings
from app.database import db_session
from app.main import app
from app.models import Base


@pytest.fixture
async def client():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)

    async def override_db():
        async with maker() as session:
            yield session

    async def override_user(request: Request):
        raw = request.headers.get("X-Test-User", "1")
        return {"id": int(raw), "first_name": f"U{raw}", "username": None}

    app.dependency_overrides[db_session] = override_db
    app.dependency_overrides[current_telegram_user] = override_user
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()
    await engine.dispose()


async def make_group(client, owner="1", member="2"):
    owner_h, member_h = {"X-Test-User": owner}, {"X-Test-User": member}
    gid = (await client.post("/api/groups", json={"name": "Team"}, headers=owner_h)).json()["id"]
    token = (await client.post(f"/api/groups/{gid}/invites", json={}, headers=owner_h)).json()["token"]
    await client.post(f"/api/groups/invites/{token}/join", headers=member_h)
    tid = (await client.post(f"/api/groups/{gid}/tables", json={"title": "Goals"}, headers=owner_h)).json()["id"]
    return gid, tid, owner_h, member_h


async def test_webhook_requires_configured_secret(client, monkeypatch):
    monkeypatch.setenv("BOT_TOKEN", "123:dummy")
    monkeypatch.setenv("WEBHOOK_SECRET", "")
    settings.cache_clear()
    try:
        payload = {"update_id": 1, "message": {"message_id": 1, "date": 1, "chat": {"id": 5, "type": "private"}, "from": {"id": 5, "is_bot": False, "first_name": "x"}, "text": "/start"}}
        r = await client.post("/telegram/webhook", json=payload)
        assert r.status_code == 503
        r = await client.post("/telegram/webhook", json=payload, headers={"X-Telegram-Bot-Api-Secret-Token": "anything"})
        assert r.status_code == 503

        monkeypatch.setenv("WEBHOOK_SECRET", "s3cret")
        settings.cache_clear()
        r = await client.post("/telegram/webhook", json=payload, headers={"X-Telegram-Bot-Api-Secret-Token": "wrong"})
        assert r.status_code == 401
        r = await client.post("/telegram/webhook", json=payload, headers={"X-Telegram-Bot-Api-Secret-Token": "s3cret"})
        assert r.status_code == 200
    finally:
        settings.cache_clear()


async def test_regular_member_cannot_read_leaderboard(client):
    gid, tid, owner, member = await make_group(client)
    await client.post(f"/api/groups/{gid}/entries?table_id={tid}", json={"name": "Secret", "weight": "2", "score": "9"}, headers=owner)
    r = await client.get(f"/api/groups/{gid}/leaderboard?table_id={tid}", headers=member)
    assert r.status_code == 403
    r = await client.get(f"/api/groups/{gid}/leaderboard?table_id={tid}", headers=owner)
    assert r.status_code == 200
    assert r.json()["leaderboard"][0]["user_id"] == 1


async def test_reminder_target_cannot_be_escalated(client):
    gid, tid, owner, member = await make_group(client)
    r = await client.post("/api/reminders", json={"text": "hi", "due_at": "2030-01-01T00:00:00Z"}, headers=member)
    rid = r.json()["id"]
    r = await client.patch(f"/api/reminders/{rid}", json={"group_id": gid}, headers=member)
    assert r.status_code == 403
    r = await client.patch(f"/api/reminders/{rid}", json={"target_user_id": 999}, headers=member)
    assert r.status_code == 403
    r = await client.post("/api/reminders", json={"text": "spam", "due_at": "2030-01-01T00:00:00Z", "target_user_id": 999}, headers=member)
    assert r.status_code == 403
    # Leaders may target group members, not strangers.
    r = await client.post("/api/reminders", json={"text": "team", "due_at": "2030-01-01T00:00:00Z", "group_id": gid, "target_user_id": 999}, headers=owner)
    assert r.status_code == 422
    r = await client.post("/api/reminders", json={"text": "team", "due_at": "2030-01-01T00:00:00Z", "group_id": gid, "target_user_id": 2}, headers=owner)
    assert r.status_code == 200


async def test_invalid_rule_and_scores_return_422(client):
    r = await client.post("/api/tables", json={"title": "X", "rule": {"aggregation": "formula", "formula": "__import__('os').system('id')"}}, headers={"X-Test-User": "1"})
    assert r.status_code == 422
    r = await client.post("/api/tables", json={"title": "X", "rule": {"grade_scale": [{"label": "A"}]}}, headers={"X-Test-User": "1"})
    assert r.status_code == 422
    r = await client.post("/api/tables", json={"title": "X", "rule": {"grade_scale": [{"min_percent": "abc", "label": "A"}]}}, headers={"X-Test-User": "1"})
    assert r.status_code == 422
    r = await client.post("/api/tables", json={"title": "Good", "rule": {"grade_scale": [{"min_percent": "50", "label": "PASS"}]}}, headers={"X-Test-User": "1"})
    assert r.status_code == 200
    tid = r.json()["id"]
    r = await client.post(f"/api/tables/{tid}/entries", json={"name": "oob", "weight": "999", "score": "1"}, headers={"X-Test-User": "1"})
    assert r.status_code == 422
    r = await client.post(f"/api/tables/{tid}/entries", json={"name": "ok", "weight": "1", "score": "5"}, headers={"X-Test-User": "1"})
    assert r.status_code == 200
    res = await client.get(f"/api/tables/{tid}/result", headers={"X-Test-User": "1"})
    assert res.status_code == 200
    assert res.json()["result"]["grade"] == "PASS"


async def test_group_table_ignores_personal_section(client):
    gid, tid, owner, member = await make_group(client)
    sid = (await client.post("/api/sections", json={"name": "U2 private"}, headers=member)).json()["id"]
    r = await client.post(f"/api/groups/{gid}/tables", json={"title": "Linked", "section_id": sid}, headers=owner)
    assert r.status_code == 200
    assert r.json()["section_id"] is None


async def test_reads_do_not_create_periods(client):
    h = {"X-Test-User": "5"}
    tid = (await client.post("/api/tables", json={"title": "T"}, headers=h)).json()["id"]
    r = await client.get(f"/api/tables/{tid}/entries?period=2030-W01", headers=h)
    assert r.status_code == 200
    assert r.json()["period"]["id"] == 0 and r.json()["entries"] == []
    r = await client.get(f"/api/tables/{tid}/result?period=2030-W01", headers=h)
    assert r.status_code == 200
    assert r.json()["period"]["id"] == 0 and r.json()["result"]["count"] == 0
    r = await client.get(f"/api/tables/{tid}/entries?period=2030-W01", headers=h)
    assert r.json()["period"]["id"] == 0


async def test_csv_export_neutralises_formulas(client):
    h = {"X-Test-User": "7"}
    await client.post("/api/sections", json={"name": "=HYPERLINK(\"http://evil\")"}, headers=h)
    r = await client.post("/api/export", json={"format": "csv"}, headers=h)
    assert r.status_code == 200
    assert "'=HYPERLINK" in r.json()["content"]


async def test_dev_login_only_on_loopback_with_setting(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)

    async def override_db():
        async with maker() as session:
            yield session

    app.dependency_overrides[db_session] = override_db
    monkeypatch.setenv("DEV_USER_ID", "4242")
    monkeypatch.setenv("BOT_TOKEN", "")
    settings.cache_clear()
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as local:
            r = await local.get("/api/me")
            assert r.status_code == 200 and r.json()["id"] == 4242
            # Real initData header always takes precedence and must be valid.
            r = await local.get("/api/me", headers={"X-Telegram-Init-Data": "auth_date=1&hash=bad"})
            assert r.status_code == 401
        async with httpx.AsyncClient(transport=transport, base_url="http://example.com") as remote:
            r = await remote.get("/api/me")
            assert r.status_code == 401
        monkeypatch.setenv("DEV_USER_ID", "0")
        settings.cache_clear()
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as local:
            r = await local.get("/api/me")
            assert r.status_code == 401
    finally:
        settings.cache_clear()
        app.dependency_overrides.clear()
        await engine.dispose()
