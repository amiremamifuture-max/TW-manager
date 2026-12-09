from __future__ import annotations
from datetime import datetime, timedelta, timezone
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.access import AccessError, create_invite, ensure_table_access, join_by_token, require_group_leader
from app.models import Base, Group, GroupMember, ScoreTable, TablePeriod, TableRule, User, UserSettings
from app.services import next_due


@pytest.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as session:
        yield session
    await engine.dispose()


async def make_user(db, uid: int) -> User:
    u = User(id=uid, first_name=f"U{uid}"); u.settings = UserSettings(); db.add(u); await db.flush(); return u


async def make_group(db, owner_id: int = 1) -> Group:
    await make_user(db, owner_id)
    g = Group(name="G", owner_id=owner_id); db.add(g); await db.flush()
    db.add(GroupMember(group_id=g.id, user_id=owner_id, role="owner")); await db.flush(); return g


async def test_personal_table_is_owner_only(db):
    await make_user(db, 1); await make_user(db, 2)
    t = ScoreTable(owner_user_id=1, title="T", rule=TableRule()); db.add(t); await db.flush()
    await ensure_table_access(db, t, 1)
    with pytest.raises(AccessError):
        await ensure_table_access(db, t, 2)


async def test_group_member_can_read_but_not_write_rules(db):
    g = await make_group(db)
    await make_user(db, 2)
    db.add(GroupMember(group_id=g.id, user_id=2, role="member")); await db.flush()
    t = ScoreTable(group_id=g.id, owner_user_id=1, title="G", is_group=True, rule=TableRule()); db.add(t); await db.flush()
    assert await ensure_table_access(db, t, 2) == "member"
    with pytest.raises(AccessError):
        await ensure_table_access(db, t, 2, write=True)
    assert await ensure_table_access(db, t, 1, write=True) == "owner"


async def test_only_leaders_create_invites_and_join_consumes_use(db):
    g = await make_group(db); await make_user(db, 2)
    db.add(GroupMember(group_id=g.id, user_id=2, role="member")); await db.flush()
    with pytest.raises(AccessError):
        await create_invite(db, g.id, 2)
    invite = await create_invite(db, g.id, 1, max_uses=1)
    await make_user(db, 3)
    joined = await join_by_token(db, invite.token, 3)
    assert joined.id == g.id
    await make_user(db, 4)
    with pytest.raises(AccessError, match="limit"):
        await join_by_token(db, invite.token, 4)


async def test_expired_and_revoked_invites(db):
    g = await make_group(db)
    await make_user(db, 2)
    invite = await create_invite(db, g.id, 1)
    invite.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db.flush()
    with pytest.raises(AccessError, match="expired"):
        await join_by_token(db, invite.token, 2)
    invite.expires_at = None; invite.revoked = True; await db.flush()
    with pytest.raises(AccessError, match="invalid"):
        await join_by_token(db, invite.token, 2)


async def test_co_leader_required_for_roles(db):
    g = await make_group(db); await make_user(db, 2)
    db.add(GroupMember(group_id=g.id, user_id=2, role="member")); await db.flush()
    with pytest.raises(AccessError):
        await require_group_leader(db, g.id, 2)


def test_recurrence_next_due():
    d = datetime(2026, 1, 31, 10, tzinfo=timezone.utc)
    assert next_due(d, "daily") == d + timedelta(days=1)
    assert next_due(d, "weekly") == d + timedelta(weeks=1)
    assert next_due(d, "monthly") == datetime(2026, 2, 28, 10, tzinfo=timezone.utc)
    assert next_due(d, "once") is None
