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
    position: int = 0


class TableRuleIn(BaseModel):
    score_min: str = "0"
    score_max: str = "10"
    weight_min: str = "0"
    weight_max: str = "10"
    weight_default: str = "1"
    aggregation: Literal["weighted_sum", "weighted_average", "plain_sum", "product", "formula"] = "weighted_sum"
    normalize_percent: bool = True
    formula: str = "weight*score"
    grade_scale: list[dict] = Field(default_factory=list)


class TableIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    table_type: Literal["tasks", "goals", "habits", "swot", "custom"] = "custom"
    period: Literal["daily", "weekly", "monthly"] = "weekly"
    section_id: int | None = None
    rule: TableRuleIn = Field(default_factory=TableRuleIn)


class EntryIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    weight: str = "1"
    score: str = "0"
    description: str = ""
    position: int = 0
    period_id: int | None = None
    period_label: str | None = None


class TodoIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    notes: str = ""
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] = "medium"
    status: Literal["open", "done"] = "open"
    section_id: int | None = None


class TodoPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = None
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] | None = None
    status: Literal["open", "done"] | None = None
    section_id: int | None = None


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class InviteIn(BaseModel):
    expires_in_hours: int | None = Field(default=None, ge=1, le=24 * 30)
    max_uses: int | None = Field(default=None, ge=1, le=1000)


class MemberRoleIn(BaseModel):
    role: Literal["co_leader", "member"]


class ReminderIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    due_at: datetime
    recurrence: Literal["once", "daily", "weekly", "monthly"] = "once"
    timezone: str = "UTC"
    group_id: int | None = None
    target_user_id: int | None = None


class ReminderPatch(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=1000)
    due_at: datetime | None = None
    recurrence: Literal["once", "daily", "weekly", "monthly"] | None = None
    timezone: str | None = None
    group_id: int | None = None
    target_user_id: int | None = None
    status: Literal["scheduled", "sent", "done", "snoozed", "failed"] | None = None


class InvoiceIn(BaseModel):
    amount_stars: int = Field(ge=1, le=100000)


class ExportIn(BaseModel):
    format: Literal["json", "csv"] = "json"
