from __future__ import annotations
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


class SettingsPatch(BaseModel):
    language: Literal["en", "fa"] | None = None
    theme: Literal["light", "dark"] | None = None
    timezone: str | None = Field(default=None, max_length=64)
    calendar: Literal["gregorian", "jalali"] | None = None
    notifications_enabled: bool | None = None


class SectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    icon: str = Field(default="📁", max_length=16)
    color: str = Field(default="#fbbf24", max_length=16)
    position: int = Field(default=0, ge=-100000, le=100000)


class GradeBandIn(BaseModel):
    min_percent: str = Field(min_length=1, max_length=32)
    label: str = Field(min_length=1, max_length=32)


class TableRuleIn(BaseModel):
    score_min: str = Field(default="0", max_length=32)
    score_max: str = Field(default="10", max_length=32)
    weight_min: str = Field(default="0", max_length=32)
    weight_max: str = Field(default="10", max_length=32)
    weight_default: str = Field(default="1", max_length=32)
    aggregation: Literal["weighted_sum", "weighted_average", "plain_sum", "product", "formula"] = "weighted_sum"
    normalize_percent: bool = True
    formula: str = Field(default="weight*score", max_length=200)
    grade_scale: list[GradeBandIn] = Field(default_factory=list, max_length=50)


class TableIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    table_type: Literal["tasks", "goals", "habits", "swot", "custom"] = "custom"
    period: Literal["daily", "weekly", "monthly"] = "weekly"
    section_id: int | None = None
    rule: TableRuleIn = Field(default_factory=TableRuleIn)


class EntryIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    weight: str = Field(default="1", max_length=32)
    score: str = Field(default="0", max_length=32)
    description: str = Field(default="", max_length=2000)
    position: int = Field(default=0, ge=-100000, le=100000)
    period_id: int | None = None
    period_label: str | None = Field(default=None, max_length=32)


class TodoIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    notes: str = Field(default="", max_length=5000)
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] = "medium"
    status: Literal["open", "done"] = "open"
    section_id: int | None = None


class TodoPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=5000)
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] | None = None
    status: Literal["open", "done"] | None = None
    section_id: int | None = None


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class GroupItemIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    notes: str = Field(default="", max_length=1000)
    due_at: datetime
    importance: int = Field(default=3, ge=1, le=5)


class GroupItemPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=1000)
    due_at: datetime | None = None
    importance: int | None = Field(default=None, ge=1, le=5)


class InviteIn(BaseModel):
    expires_in_hours: int | None = Field(default=None, ge=1, le=24 * 30)
    max_uses: int | None = Field(default=None, ge=1, le=1000)


class MemberRoleIn(BaseModel):
    role: Literal["co_leader", "member"]


class ReminderIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    due_at: datetime
    recurrence: Literal["once", "daily", "weekly", "monthly"] = "once"
    timezone: str = Field(default="UTC", max_length=64)
    group_id: int | None = None
    target_user_id: int | None = None


class ReminderPatch(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=1000)
    due_at: datetime | None = None
    recurrence: Literal["once", "daily", "weekly", "monthly"] | None = None
    timezone: str | None = Field(default=None, max_length=64)
    group_id: int | None = None
    target_user_id: int | None = None
    status: Literal["scheduled", "sent", "done", "snoozed", "failed"] | None = None


class InvoiceIn(BaseModel):
    amount_stars: int = Field(ge=1, le=100000)


class ExportIn(BaseModel):
    format: Literal["json", "csv"] = "json"
