from __future__ import annotations
import pytest
import httpx
from fastapi import Request
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.auth import current_telegram_user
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
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()
    await engine.dispose()


async def test_personal_data_is_private(client):
    r = await client.get("/api/me", headers={"X-Test-User": "1"})
    assert r.status_code == 200
    r = await client.post("/api/sections", json={"name": "Study"}, headers={"X-Test-User": "1"})
    assert r.status_code == 200, r.text
    section_id = r.json()["id"]
    r = await client.post("/api/tables", json={"title": "Week", "period": "weekly", "section_id": section_id}, headers={"X-Test-User": "1"})
    assert r.status_code == 200, r.text
    table_id = r.json()["id"]
    r = await client.post(f"/api/tables/{table_id}/entries", json={"name": "Read", "weight": "2", "score": "8"}, headers={"X-Test-User": "1"})
    assert r.status_code == 200, r.text
    r = await client.get(f"/api/tables/{table_id}/result", headers={"X-Test-User": "1"})
    assert r.status_code == 200
    assert r.json()["result"]["total"] == "16.0000"

    r = await client.get(f"/api/tables/{table_id}", headers={"X-Test-User": "2"})
    assert r.status_code == 403
    r = await client.get("/api/tables", headers={"X-Test-User": "2"})
    assert r.json() == []


async def test_group_member_cannot_edit_group_rules(client):
    owner = {"X-Test-User": "1"}
    member = {"X-Test-User": "2"}
    r = await client.post("/api/groups", json={"name": "Business"}, headers=owner)
    group_id = r.json()["id"]
    r = await client.post(f"/api/groups/{group_id}/invites", json={"max_uses": 5}, headers=owner)
    token = r.json()["token"]
    r = await client.post(f"/api/groups/invites/{token}/join", headers=member)
    assert r.status_code == 200, r.text
    r = await client.post(f"/api/groups/{group_id}/tables", json={"title": "Group goals", "period": "weekly"}, headers=owner)
    table_id = r.json()["id"]
    r = await client.patch(f"/api/tables/{table_id}/rules", json={"score_min": "0", "score_max": "5"}, headers=member)
    assert r.status_code == 403
    r = await client.get(f"/api/tables/{table_id}", headers=member)
    assert r.status_code == 200


async def test_settings_and_delete_me(client):
    r = await client.patch("/api/settings", json={"language": "fa", "theme": "light", "calendar": "jalali"}, headers={"X-Test-User": "9"})
    assert r.status_code == 200
    assert r.json()["settings"]["language"] == "fa"
    r = await client.delete("/api/me", headers={"X-Test-User": "9"})
    assert r.json() == {"deleted": True}
    r = await client.get("/api/me", headers={"X-Test-User": "9"})
    assert r.status_code == 200
    assert r.json()["settings"]["language"] == "en"


async def test_group_entries_todos_and_reminders(client):
    owner = {"X-Test-User": "11"}
    member = {"X-Test-User": "12"}
    r = await client.post("/api/groups", json={"name": "Team"}, headers=owner)
    group_id = r.json()["id"]
    r = await client.post(f"/api/groups/{group_id}/invites", json={"max_uses": 5}, headers=owner)
    token = r.json()["token"]
    r = await client.post(f"/api/groups/invites/{token}/join", headers=member)
    assert r.status_code == 200, r.text
    r = await client.post(f"/api/groups/{group_id}/tables", json={"title": "Goals", "period": "weekly"}, headers=owner)
    table_id = r.json()["id"]

    r = await client.post(f"/api/groups/{group_id}/entries?table_id={table_id}", json={"name": "Ship", "weight": "2", "score": "4"}, headers=member)
    assert r.status_code == 200, r.text
    r = await client.get(f"/api/groups/{group_id}/entries?table_id={table_id}", headers=owner)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["entries"][0]["name"] == "Ship"
    assert body["entries"][0]["user_id"] == 12
    r = await client.get(f"/api/groups/{group_id}/leaderboard?table_id={table_id}", headers=owner)
    assert r.status_code == 200, r.text
    assert r.json()["leaderboard"][0]["user_id"] == 12

    r = await client.post("/api/todos", json={"title": "Write"}, headers=member)
    todo_id = r.json()["id"]
    r = await client.patch(f"/api/todos/{todo_id}", json={"status": "done"}, headers=member)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "done"

    r = await client.post("/api/reminders", json={"text": "Ping", "due_at": "2030-01-01T00:00:00Z"}, headers=member)
    assert r.status_code == 200, r.text
    reminder_id = r.json()["id"]
    r = await client.patch(f"/api/reminders/{reminder_id}", json={"status": "done"}, headers=member)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "done"
