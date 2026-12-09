from __future__ import annotations
import secrets
from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from .models import Group, GroupMember, InviteLink, Section, ScoreTable, Entry, TablePeriod, AuditLog


class AccessError(PermissionError):
    pass


def now_utc():
    return datetime.now(timezone.utc)


async def get_group_role(db: AsyncSession, group_id: int, user_id: int) -> str | None:
    m = await db.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id))
    return m.role if m else None


async def require_group_member(db: AsyncSession, group_id: int, user_id: int) -> GroupMember:
    m = await db.scalar(select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id))
    if not m:
        raise AccessError("Not a group member")
    return m


async def require_group_leader(db: AsyncSession, group_id: int, user_id: int) -> GroupMember:
    m = await require_group_member(db, group_id, user_id)
    if m.role not in {"owner", "co_leader"}:
        raise AccessError("Leader role required")
    return m


async def ensure_personal_section_owner(db: AsyncSession, section_id: int, user_id: int) -> Section:
    s = await db.get(Section, section_id)
    if not s or s.user_id != user_id:
        raise AccessError("Section not found")
    return s


async def ensure_table_access(db: AsyncSession, table: ScoreTable, user_id: int, *, write: bool = False) -> str:
    if table.is_group:
        role = await get_group_role(db, table.group_id, user_id) if table.group_id else None
        if not role:
            raise AccessError("Table not found")
        if write and role not in {"owner", "co_leader"}:
            # members may write their own entries through dedicated endpoint; table/rule edits require leader.
            raise AccessError("Leader role required")
        return role
    if table.owner_user_id != user_id:
        raise AccessError("Table not found")
    return "owner"


def new_invite_token() -> str:
    return secrets.token_urlsafe(24)


async def create_invite(db: AsyncSession, group_id: int, creator_id: int, expires_in_hours: int | None = None, max_uses: int | None = None) -> InviteLink:
    await require_group_leader(db, group_id, creator_id)
    expires_at = now_utc() + timedelta(hours=expires_in_hours) if expires_in_hours else None
    invite = InviteLink(group_id=group_id, token=new_invite_token(), created_by=creator_id, expires_at=expires_at, max_uses=max_uses)
    db.add(invite)
    await db.flush()
    return invite


async def join_by_token(db: AsyncSession, token: str, user_id: int) -> Group:
    invite = await db.scalar(select(InviteLink).where(InviteLink.token == token))
    if not invite or invite.revoked:
        raise AccessError("Invite invalid")
    if invite.expires_at and invite.expires_at < now_utc():
        raise AccessError("Invite expired")
    if invite.max_uses is not None and invite.uses >= invite.max_uses:
        raise AccessError("Invite limit reached")
    existing = await db.scalar(select(GroupMember).where(GroupMember.group_id == invite.group_id, GroupMember.user_id == user_id))
    if not existing:
        db.add(GroupMember(group_id=invite.group_id, user_id=user_id, role="member"))
        invite.uses += 1
        await db.flush()
    group = await db.get(Group, invite.group_id)
    assert group
    return group


async def audit(db: AsyncSession, *, actor_user_id: int | None, group_id: int | None = None, table_id: int | None = None, action: str, details: str = ""):
    db.add(AuditLog(actor_user_id=actor_user_id, group_id=group_id, table_id=table_id, action=action, details=details))
    await db.flush()
