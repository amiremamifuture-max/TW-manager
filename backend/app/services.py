from __future__ import annotations
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from core.scoring import D, ScoreRule, GradeBand, RowInput, calculate, DEFAULT_GRADE_SCALE, validate_bands


def utcnow():
    return datetime.now(timezone.utc)


def period_label(period: str, when: datetime | None = None) -> str:
    when = when or utcnow()
    if period == "daily":
        return when.strftime("%Y-%m-%d")
    if period == "monthly":
        return when.strftime("%Y-%m")
    iso = when.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def rule_from_model(rule) -> ScoreRule:
    return ScoreRule(
        score_min=Decimal(rule.score_min),
        score_max=Decimal(rule.score_max),
        weight_min=Decimal(rule.weight_min),
        weight_max=Decimal(rule.weight_max),
        weight_default=Decimal(rule.weight_default),
        aggregation=rule.aggregation,
        normalize_percent=bool(rule.normalize_percent),
        formula=rule.formula or "weight*score",
    )


def bands_from_model(rule) -> list[GradeBand]:
    data = rule.grade_scale or []
    if not data:
        return DEFAULT_GRADE_SCALE
    if not isinstance(data, list) or len(data) > 50:
        raise ValueError("Invalid grade scale")
    bands: list[GradeBand] = []
    for item in data:
        if not isinstance(item, dict) or "min_percent" not in item or "label" not in item:
            raise ValueError("Each grade band needs min_percent and label")
        bands.append(GradeBand(D(item["min_percent"]), str(item["label"])))
    validate_bands(bands)
    return bands


def calc_entries(entries, rule_model) -> dict:
    rows = [RowInput(e.weight, e.score, e.name, e.description) for e in entries]
    return calculate(rows, rule_from_model(rule_model), bands_from_model(rule_model))


def next_due(due_at: datetime, recurrence: str) -> datetime | None:
    if recurrence == "once":
        return None
    if recurrence == "daily":
        return due_at + timedelta(days=1)
    if recurrence == "weekly":
        return due_at + timedelta(weeks=1)
    if recurrence == "monthly":
        month = due_at.month + 1
        year = due_at.year + (month - 1) // 12
        month = ((month - 1) % 12) + 1
        day = min(due_at.day, 28)
        return due_at.replace(year=year, month=month, day=day)
    return None
