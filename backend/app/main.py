from __future__ import annotations
import asyncio
import csv
from contextlib import asynccontextmanager
import io
import json
from datetime import datetime, timezone
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .access import AccessError, audit, create_invite, ensure_personal_section_owner, ensure_table_access, join_by_token, require_group_leader, require_group_member
from .auth import current_telegram_user
from .config import admin_ids, settings
from .database import db_session, engine
from .models import Base, Entry, Group, GroupMember, Payment, Reminder, ScoreTable, Section, TablePeriod, TableRule, Todo, User, UserSettings
from .schemas import EntryIn, ExportIn, GroupIn, InviteIn, InvoiceIn, MemberRoleIn, ReminderIn, ReminderPatch, SectionIn, SettingsPatch, TableIn, TableRuleIn, TodoIn, TodoPatch
from .services import calc_entries, period_label, rule_from_model
from .scheduler import start_scheduler, stop_scheduler
from core.scoring import validate_rule

@asynccontextmanager
async def lifespan(_: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    start_scheduler()
    try:
        yield
    finally:
        await stop_scheduler()


app = FastAPI(title="Time & Work Manager", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in settings().api_origin.split(",") if x.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)

project_dir = Path(__file__).resolve().parents[2]
web_dir = project_dir / "dist"
if not web_dir.exists():
    web_dir = Path(__file__).resolve().parents[1] / "web"
assets_dir = web_dir / "assets"
if assets_dir.exists():
    app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


def err(status: int, msg: str):
    raise HTTPException(status_code=status, detail=msg)


async def get_or_create_user(db: AsyncSession, tg: dict) -> User:
    user = await db.scalar(select(User).options(selectinload(User.settings)).where(User.id == tg["id"]))
    if user:
        changed = False
        if user.first_name != tg.get("first_name", ""):
            user.first_name = tg.get("first_name", ""); changed = True
        if user.username != tg.get("username"):
            user.username = tg.get("username"); changed = True
        if changed:
            await db.commit()
            await db.refresh(user, attribute_names=["settings"])
        return user
    user = User(id=tg["id"], username=tg.get("username"), first_name=tg.get("first_name", ""))
    user.settings = UserSettings()
    db.add(user)
    await db.flush()
    await db.commit()
    await db.refresh(user, attribute_names=["settings"])
    return user


def user_payload(user: User):
    s = user.settings
    return {"id": user.id, "first_name": user.first_name, "username": user.username, "settings": {"language": s.language, "theme": s.theme, "timezone": s.timezone, "calendar": s.calendar, "notifications_enabled": s.notifications_enabled, "supporter_badge": s.supporter_badge}}


@app.exception_handler(AccessError)
async def access_error(_, exc: AccessError):
    return JSONResponse({"detail": str(exc)}, status_code=403)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/telegram/webhook")
async def telegram_webhook(request: Request):
    secret = settings().webhook_secret
    if secret and request.headers.get("X-Telegram-Bot-Api-Secret-Token") != secret:
        err(401, "Unauthorized")
    if not settings().bot_token:
        err(503, "BOT_TOKEN is not configured")
    from bot import feed
    asyncio.create_task(feed(await request.json(), settings().bot_token))
    return {"ok": True}


@app.get("/", include_in_schema=False)
async def index():
    f = web_dir / "index.html"
    if f.exists():
        return FileResponse(f)
    return {"status": "ok"}


@app.get("/api/me")
async def me(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    user = await get_or_create_user(db, tg)
    return user_payload(user)


@app.patch("/api/settings")
async def patch_settings(body: SettingsPatch, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    user = await get_or_create_user(db, tg)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(user.settings, k, v)
    await db.commit(); await db.refresh(user, attribute_names=["settings"])
    return user_payload(user)


@app.delete("/api/me")
async def delete_me(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    user = await db.scalar(select(User).options(selectinload(User.settings)).where(User.id == tg["id"]))
    if user:
        await db.delete(user)
        await db.commit()
    return {"deleted": True}


@app.get("/api/sections")
async def list_sections(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    rows = (await db.scalars(select(Section).where(Section.user_id == tg["id"]).order_by(Section.position, Section.id))).all()
    return [{"id": s.id, "name": s.name, "icon": s.icon, "color": s.color, "position": s.position} for s in rows]


@app.post("/api/sections")
async def create_section(body: SectionIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    s = Section(user_id=tg["id"], **body.model_dump())
    db.add(s); await db.commit(); await db.refresh(s)
    return {"id": s.id, "name": s.name, "icon": s.icon, "color": s.color, "position": s.position}


@app.patch("/api/sections/{section_id}")
async def update_section(section_id: int, body: SectionIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    s = await ensure_personal_section_owner(db, section_id, tg["id"])
    for k, v in body.model_dump().items(): setattr(s, k, v)
    await db.commit()
    return {"id": s.id, "name": s.name, "icon": s.icon, "color": s.color, "position": s.position}


@app.delete("/api/sections/{section_id}")
async def delete_section(section_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    s = await ensure_personal_section_owner(db, section_id, tg["id"])
    await db.delete(s); await db.commit()
    return {"deleted": True}


def table_payload(t: ScoreTable):
    r = t.rule
    return {"id": t.id, "title": t.title, "table_type": t.table_type, "period": t.period, "section_id": t.section_id, "group_id": t.group_id, "is_group": t.is_group,
            "rule": {"score_min": r.score_min, "score_max": r.score_max, "weight_min": r.weight_min, "weight_max": r.weight_max, "weight_default": r.weight_default, "aggregation": r.aggregation, "normalize_percent": r.normalize_percent, "formula": r.formula, "grade_scale": r.grade_scale}}


async def _create_table(db: AsyncSession, *, owner_user_id: int | None, group_id: int | None, body: TableIn, is_group: bool):
    rule = TableRule(**body.rule.model_dump())
    validate_rule(rule_from_model(rule))
    t = ScoreTable(owner_user_id=owner_user_id, group_id=group_id, section_id=body.section_id, title=body.title, table_type=body.table_type, period=body.period, is_group=is_group, rule=rule)
    db.add(t); await db.flush()
    db.add(TablePeriod(table_id=t.id, label=period_label(body.period)))
    await db.flush()
    return t


@app.get("/api/tables")
async def list_tables(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    rows = (await db.scalars(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.owner_user_id == tg["id"], ScoreTable.is_group.is_(False)).order_by(ScoreTable.id.desc()))).all()
    return [table_payload(t) for t in rows]


@app.post("/api/tables")
async def create_table(body: TableIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    if body.section_id:
        await ensure_personal_section_owner(db, body.section_id, tg["id"])
    t = await _create_table(db, owner_user_id=tg["id"], group_id=None, body=body, is_group=False)
    await db.commit()
    t = await db.scalar(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.id == t.id))
    return table_payload(t)


async def _get_table(db: AsyncSession, table_id: int) -> ScoreTable:
    t = await db.scalar(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.id == table_id))
    if not t: err(404, "Table not found")
    return t


@app.get("/api/tables/{table_id}")
async def get_table(table_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id)
    await ensure_table_access(db, t, tg["id"])
    return table_payload(t)


@app.patch("/api/tables/{table_id}")
async def patch_table(table_id: int, body: TableIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id)
    await ensure_table_access(db, t, tg["id"], write=True)
    if not t.is_group and body.section_id:
        await ensure_personal_section_owner(db, body.section_id, tg["id"])
    t.title, t.table_type, t.period, t.section_id = body.title, body.table_type, body.period, body.section_id
    for k, v in body.rule.model_dump().items(): setattr(t.rule, k, v)
    validate_rule(rule_from_model(t.rule))
    await db.commit(); await db.refresh(t)
    return table_payload(t)


@app.delete("/api/tables/{table_id}")
async def delete_table(table_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id)
    await ensure_table_access(db, t, tg["id"], write=True)
    await db.delete(t); await db.commit(); return {"deleted": True}


@app.patch("/api/tables/{table_id}/rules")
async def patch_rules(table_id: int, body: TableRuleIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id)
    await ensure_table_access(db, t, tg["id"], write=True)
    for k, v in body.model_dump().items(): setattr(t.rule, k, v)
    validate_rule(rule_from_model(t.rule))
    await audit(db, actor_user_id=tg["id"], group_id=t.group_id, table_id=t.id, action="rules_updated", details=t.title)
    await db.commit(); return table_payload(t)


async def _get_or_create_period(db: AsyncSession, table: ScoreTable, label: str | None) -> TablePeriod:
    label = label or period_label(table.period)
    p = await db.scalar(select(TablePeriod).where(TablePeriod.table_id == table.id, TablePeriod.label == label))
    if p: return p
    p = TablePeriod(table_id=table.id, label=label)
    db.add(p); await db.flush(); return p


@app.get("/api/tables/{table_id}/periods")
async def list_periods(table_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id); await ensure_table_access(db, t, tg["id"])
    rows = (await db.scalars(select(TablePeriod).where(TablePeriod.table_id == table_id).order_by(TablePeriod.id.desc()))).all()
    return [{"id": p.id, "label": p.label} for p in rows]


@app.post("/api/tables/{table_id}/periods")
async def create_period(table_id: int, label: str | None = Query(default=None), tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id); await ensure_table_access(db, t, tg["id"], write=True)
    p = await _get_or_create_period(db, t, label); await db.commit()
    return {"id": p.id, "label": p.label}


@app.get("/api/tables/{table_id}/entries")
async def list_entries(table_id: int, period: str | None = None, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id); role = await ensure_table_access(db, t, tg["id"])
    p = await _get_or_create_period(db, t, period)
    q = select(Entry).where(Entry.period_id == p.id)
    if t.is_group and role == "member":
        q = q.where(Entry.user_id == tg["id"])
    rows = (await db.scalars(q.order_by(Entry.position, Entry.id))).all()
    return {"period": {"id": p.id, "label": p.label}, "entries": [{"id": e.id, "name": e.name, "weight": e.weight, "score": e.score, "description": e.description, "position": e.position, "user_id": e.user_id} for e in rows]}


@app.post("/api/tables/{table_id}/entries")
async def create_entry(table_id: int, body: EntryIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id); await ensure_table_access(db, t, tg["id"])
    p = await _get_or_create_period(db, t, body.period_label)
    e = Entry(period_id=p.id, user_id=tg["id"], name=body.name, weight=body.weight, score=body.score, description=body.description, position=body.position)
    calc_entries([e], t.rule)
    db.add(e); await db.flush()
    await audit(db, actor_user_id=tg["id"], group_id=t.group_id, table_id=t.id, action="entry_created", details=f"{e.name}:{e.score}")
    await db.commit(); await db.refresh(e)
    return {"id": e.id, "name": e.name, "weight": e.weight, "score": e.score, "description": e.description, "position": e.position, "user_id": e.user_id, "period_id": p.id}


@app.patch("/api/entries/{entry_id}")
async def patch_entry(entry_id: int, body: EntryIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    e = await db.get(Entry, entry_id)
    if not e: err(404, "Entry not found")
    p = await db.get(TablePeriod, e.period_id); t = await _get_table(db, p.table_id)
    role = await ensure_table_access(db, t, tg["id"])
    if t.is_group and role == "member" and e.user_id != tg["id"]:
        err(403, "Cannot edit others entries")
    if not t.is_group and e.user_id != tg["id"]:
        err(403, "Cannot edit")
    for k, v in body.model_dump(exclude={"period_id","period_label"}).items(): setattr(e, k, v)
    calc_entries([e], t.rule)
    await audit(db, actor_user_id=tg["id"], group_id=t.group_id, table_id=t.id, action="entry_updated", details=f"{e.id}:{e.score}")
    await db.commit(); return {"id": e.id}


@app.delete("/api/entries/{entry_id}")
async def delete_entry(entry_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    e = await db.get(Entry, entry_id)
    if not e: err(404, "Entry not found")
    p = await db.get(TablePeriod, e.period_id); t = await _get_table(db, p.table_id)
    role = await ensure_table_access(db, t, tg["id"])
    if t.is_group and role == "member" and e.user_id != tg["id"]:
        err(403, "Cannot delete others entries")
    await db.delete(e); await db.commit(); return {"deleted": True}


@app.get("/api/tables/{table_id}/result")
async def table_result(table_id: int, period: str | None = None, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await _get_table(db, table_id); role = await ensure_table_access(db, t, tg["id"])
    p = await _get_or_create_period(db, t, period)
    q = select(Entry).where(Entry.period_id == p.id)
    if t.is_group and role == "member":
        q = q.where(Entry.user_id == tg["id"])
    rows = (await db.scalars(q.order_by(Entry.position, Entry.id))).all()
    return {"period": {"id": p.id, "label": p.label}, "result": calc_entries(rows, t.rule)}


@app.get("/api/todos")
async def list_todos(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    rows = (await db.scalars(select(Todo).where(Todo.user_id == tg["id"]).order_by(Todo.id.desc()))).all()
    return [{"id": t.id, "title": t.title, "notes": t.notes, "due_at": t.due_at.isoformat() if t.due_at else None, "priority": t.priority, "status": t.status, "section_id": t.section_id} for t in rows]


@app.post("/api/todos")
async def create_todo(body: TodoIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    if body.section_id: await ensure_personal_section_owner(db, body.section_id, tg["id"])
    t = Todo(user_id=tg["id"], **body.model_dump()); db.add(t); await db.commit(); await db.refresh(t)
    return {"id": t.id, "title": t.title, "notes": t.notes, "due_at": t.due_at.isoformat() if t.due_at else None, "priority": t.priority, "status": t.status, "section_id": t.section_id}


@app.patch("/api/todos/{todo_id}")
async def patch_todo(todo_id: int, body: TodoPatch, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await db.get(Todo, todo_id)
    if not t or t.user_id != tg["id"]: err(404, "Todo not found")
    for k, v in body.model_dump(exclude_none=True).items(): setattr(t, k, v)
    await db.commit(); return {"id": t.id, "title": t.title, "notes": t.notes, "due_at": t.due_at.isoformat() if t.due_at else None, "priority": t.priority, "status": t.status, "section_id": t.section_id}


@app.delete("/api/todos/{todo_id}")
async def delete_todo(todo_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    t = await db.get(Todo, todo_id)
    if not t or t.user_id != tg["id"]: err(404, "Todo not found")
    await db.delete(t); await db.commit(); return {"deleted": True}


@app.get("/api/groups")
async def list_groups(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    rows = (await db.execute(select(Group, GroupMember.role).join(GroupMember, GroupMember.group_id == Group.id).where(GroupMember.user_id == tg["id"]).order_by(Group.id.desc()))).all()
    return [{"id": g.id, "name": g.name, "owner_id": g.owner_id, "role": role} for g, role in rows]


@app.post("/api/groups")
async def create_group(body: GroupIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    g = Group(name=body.name, owner_id=tg["id"]); db.add(g); await db.flush()
    db.add(GroupMember(group_id=g.id, user_id=tg["id"], role="owner"))
    await db.commit(); return {"id": g.id, "name": g.name, "role": "owner"}


@app.post("/api/groups/{group_id}/invites")
async def create_group_invite(group_id: int, body: InviteIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    invite = await create_invite(db, group_id, tg["id"], body.expires_in_hours, body.max_uses)
    await db.commit()
    link = f"https://t.me/{settings().bot_username}?start=join_{invite.token}"
    return {"token": invite.token, "link": link, "expires_at": invite.expires_at.isoformat() if invite.expires_at else None, "max_uses": invite.max_uses}


@app.post("/api/groups/invites/{token}/join")
async def join_group(token: str, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    g = await join_by_token(db, token, tg["id"])
    await audit(db, actor_user_id=tg["id"], group_id=g.id, action="member_joined", details=str(tg["id"]))
    await db.commit(); return {"id": g.id, "name": g.name, "role": "member", "joined": True}


@app.get("/api/groups/{group_id}/members")
async def group_members(group_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_member(db, group_id, tg["id"])
    rows = (await db.execute(select(GroupMember, User).join(User, User.id == GroupMember.user_id).where(GroupMember.group_id == group_id).order_by(GroupMember.id))).all()
    return [{"user_id": m.user_id, "role": m.role, "first_name": u.first_name, "username": u.username} for m, u in rows]


@app.patch("/api/groups/{group_id}/members/{user_id}")
async def patch_member(group_id: int, user_id: int, body: MemberRoleIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_leader(db, group_id, tg["id"])
    m = await db.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id))
    if not m: err(404, "Member not found")
    if m.role == "owner": err(400, "Cannot change owner")
    m.role = body.role
    await audit(db, actor_user_id=tg["id"], group_id=group_id, action="role_changed", details=f"{user_id}:{body.role}")
    await db.commit(); return {"ok": True, "user_id": user_id, "role": m.role}


@app.delete("/api/groups/{group_id}/members/{user_id}")
async def remove_member(group_id: int, user_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    actor = await require_group_member(db, group_id, tg["id"])
    m = await db.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id))
    if not m: err(404, "Member not found")
    self_leave = tg["id"] == user_id
    if not self_leave and actor.role not in {"owner", "co_leader"}:
        err(403, "Leader role required")
    if m.role == "owner": err(400, "Owner cannot leave")
    await db.delete(m)
    await audit(db, actor_user_id=tg["id"], group_id=group_id, action="member_removed", details=str(user_id))
    await db.commit(); return {"deleted": True}


@app.post("/api/groups/{group_id}/tables")
async def create_group_table(group_id: int, body: TableIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_leader(db, group_id, tg["id"])
    t = await _create_table(db, owner_user_id=tg["id"], group_id=group_id, body=body, is_group=True)
    await db.commit(); t = await db.scalar(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.id == t.id))
    return table_payload(t)


@app.get("/api/groups/{group_id}/tables")
async def list_group_tables(group_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_member(db, group_id, tg["id"])
    rows = (await db.scalars(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.group_id == group_id, ScoreTable.is_group.is_(True)).order_by(ScoreTable.id.desc()))).all()
    return [table_payload(t) for t in rows]


@app.get("/api/groups/{group_id}/entries")
async def list_group_entries(group_id: int, table_id: int, period: str | None = None, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    role = (await require_group_member(db, group_id, tg["id"])).role
    t = await _get_table(db, table_id)
    if t.group_id != group_id: err(404, "Table not found")
    p = await _get_or_create_period(db, t, period)
    q = select(Entry, User.first_name).join(User, User.id == Entry.user_id).where(Entry.period_id == p.id)
    if role == "member":
        q = q.where(Entry.user_id == tg["id"])
    rows = (await db.execute(q.order_by(Entry.user_id, Entry.position, Entry.id))).all()
    return {"period": {"id": p.id, "label": p.label}, "entries": [{"id": e.id, "table_id": t.id, "name": e.name, "weight": e.weight, "score": e.score, "description": e.description, "position": e.position, "user_id": e.user_id, "first_name": name} for e, name in rows]}


@app.post("/api/groups/{group_id}/entries")
async def create_group_entry(group_id: int, table_id: int, body: EntryIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_member(db, group_id, tg["id"])
    t = await _get_table(db, table_id)
    if t.group_id != group_id: err(404, "Table not found")
    p = await _get_or_create_period(db, t, body.period_label)
    e = Entry(period_id=p.id, user_id=tg["id"], name=body.name, weight=body.weight, score=body.score, description=body.description, position=body.position)
    calc_entries([e], t.rule)
    db.add(e); await db.flush()
    await audit(db, actor_user_id=tg["id"], group_id=group_id, table_id=t.id, action="group_entry_created", details=f"{e.name}:{e.score}")
    await db.commit(); return {"id": e.id, "user_id": e.user_id, "table_id": t.id}


@app.get("/api/groups/{group_id}/leaderboard")
async def leaderboard(group_id: int, table_id: int, period: str | None = None, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await require_group_member(db, group_id, tg["id"])
    t = await _get_table(db, table_id)
    if t.group_id != group_id: err(404, "Table not found")
    p = await _get_or_create_period(db, t, period)
    rows = (await db.execute(select(Entry, User.first_name).join(User, User.id == Entry.user_id).where(Entry.period_id == p.id))).all()
    by_user = {}
    for e, name in rows:
        by_user.setdefault(e.user_id, {"user_id": e.user_id, "first_name": name, "entries": []})
        by_user[e.user_id]["entries"].append(e)
    out = []
    for item in by_user.values():
        result = calc_entries(item["entries"], t.rule)
        out.append({"user_id": item["user_id"], "first_name": item["first_name"], "total": result["total"], "percent": result["percent"], "grade": result["grade"], "count": result["count"]})
    out.sort(key=lambda x: float(x["percent"]), reverse=True)
    return {"period": {"id": p.id, "label": p.label}, "leaderboard": out}


@app.get("/api/reminders")
async def list_reminders(tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    rows = (await db.scalars(select(Reminder).where(Reminder.user_id == tg["id"]).order_by(Reminder.due_at.desc()))).all()
    return [{"id": r.id, "text": r.text, "due_at": r.due_at.isoformat(), "recurrence": r.recurrence, "timezone": r.timezone, "status": r.status, "group_id": r.group_id, "target_user_id": r.target_user_id, "last_sent_at": r.last_sent_at.isoformat() if r.last_sent_at else None} for r in rows]


@app.post("/api/reminders")
async def create_reminder(body: ReminderIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    if body.group_id:
        await require_group_leader(db, body.group_id, tg["id"])
    r = Reminder(user_id=tg["id"], **body.model_dump()); db.add(r); await db.commit(); await db.refresh(r)
    return {"id": r.id, "text": r.text, "due_at": r.due_at.isoformat(), "recurrence": r.recurrence, "timezone": r.timezone, "status": r.status, "group_id": r.group_id, "target_user_id": r.target_user_id}


@app.patch("/api/reminders/{reminder_id}")
async def patch_reminder(reminder_id: int, body: ReminderPatch, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    r = await db.get(Reminder, reminder_id)
    if not r or r.user_id != tg["id"]: err(404, "Reminder not found")
    for k, v in body.model_dump(exclude_none=True).items(): setattr(r, k, v)
    await db.commit(); return {"id": r.id, "text": r.text, "due_at": r.due_at.isoformat(), "recurrence": r.recurrence, "timezone": r.timezone, "status": r.status, "group_id": r.group_id, "target_user_id": r.target_user_id}


@app.delete("/api/reminders/{reminder_id}")
async def delete_reminder(reminder_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    r = await db.get(Reminder, reminder_id)
    if not r or r.user_id != tg["id"]: err(404, "Reminder not found")
    await db.delete(r); await db.commit(); return {"deleted": True}


@app.post("/api/payments/invoice-link")
async def invoice_link(body: InvoiceIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    await get_or_create_user(db, tg)
    token = settings().bot_token
    if not token:
        err(400, "BOT_TOKEN is required")
    import httpx
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(f"https://api.telegram.org/bot{token}/createInvoiceLink", json={
            "title": "Support Time & Work Manager",
            "description": "Voluntary support via Telegram Stars",
            "payload": f"support:{tg['id']}:{body.amount_stars}",
            "currency": "XTR",
            "prices": [{"label": "Support", "amount": body.amount_stars}],
        })
    data = resp.json()
    if not data.get("ok"):
        err(502, f"Telegram error: {data}")
    return {"url": data["result"]}


@app.post("/api/admin/payments/{payment_id}/refund")
async def refund_payment(payment_id: int, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    if tg["id"] not in admin_ids():
        err(403, "Admin only")
    payment = await db.get(Payment, payment_id)
    if not payment:
        err(404, "Payment not found")
    import httpx
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(f"https://api.telegram.org/bot{settings().bot_token}/refundStarPayment", json={"user_id": payment.user_id, "telegram_payment_charge_id": payment.telegram_charge_id})
    if not resp.json().get("ok"):
        err(502, "Telegram refund failed")
    payment.status = "refunded"
    payment.refunded_at = datetime.now(timezone.utc)
    await db.commit()
    return {"refunded": True}


@app.post("/api/export")
async def export_data(body: ExportIn, tg: dict = Depends(current_telegram_user), db: AsyncSession = Depends(db_session)):
    user = await get_or_create_user(db, tg)
    sections = (await db.scalars(select(Section).where(Section.user_id == tg["id"]))).all()
    tables = (await db.scalars(select(ScoreTable).options(selectinload(ScoreTable.rule)).where(ScoreTable.owner_user_id == tg["id"], ScoreTable.is_group.is_(False)))).all()
    todos = (await db.scalars(select(Todo).where(Todo.user_id == tg["id"]))).all()
    reminders = (await db.scalars(select(Reminder).where(Reminder.user_id == tg["id"]))).all()
    payload = {
        "user": user_payload(user),
        "sections": [{"id": s.id, "name": s.name, "icon": s.icon, "color": s.color} for s in sections],
        "tables": [table_payload(t) for t in tables],
        "todos": [{"id": t.id, "title": t.title, "notes": t.notes, "status": t.status, "priority": t.priority, "due_at": t.due_at.isoformat() if t.due_at else None} for t in todos],
        "reminders": [{"id": r.id, "text": r.text, "due_at": r.due_at.isoformat(), "recurrence": r.recurrence, "status": r.status} for r in reminders],
    }
    if body.format == "json":
        return {"filename": "time-work-manager-export.json", "content": json.dumps(payload, ensure_ascii=False, indent=2)}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["type", "id", "name", "value"])
    for s in payload["sections"]:
        w.writerow(["section", s["id"], s["name"], s["color"]])
    for t in payload["tables"]:
        w.writerow(["table", t["id"], t["title"], t["table_type"]])
    for td in payload["todos"]:
        w.writerow(["todo", td["id"], td["title"], td["status"]])
    return {"filename": "time-work-manager-export.csv", "content": buf.getvalue()}
