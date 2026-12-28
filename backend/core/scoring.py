from __future__ import annotations
import ast
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Iterable

Q = Decimal("0.0001")


def D(value: object) -> Decimal:
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise ValueError(f"Invalid number: {value}") from exc


def q(value: Decimal) -> Decimal:
    return value.quantize(Q, rounding=ROUND_HALF_UP)


@dataclass(slots=True)
class ScoreRule:
    score_min: Decimal
    score_max: Decimal
    weight_min: Decimal
    weight_max: Decimal
    weight_default: Decimal
    aggregation: str
    normalize_percent: bool
    formula: str = "weight*score"


@dataclass(slots=True)
class GradeBand:
    min_percent: Decimal
    label: str


@dataclass(slots=True)
class RowInput:
    weight: object
    score: object
    name: str = ""
    description: str = ""


DEFAULT_GRADE_SCALE = [
    GradeBand(Decimal("97"), "A+"), GradeBand(Decimal("93"), "A"), GradeBand(Decimal("90"), "A-"),
    GradeBand(Decimal("87"), "B+"), GradeBand(Decimal("83"), "B"), GradeBand(Decimal("80"), "B-"),
    GradeBand(Decimal("77"), "C+"), GradeBand(Decimal("73"), "C"), GradeBand(Decimal("70"), "C-"),
    GradeBand(Decimal("60"), "D"), GradeBand(Decimal("0"), "F"),
]
AGGREGATIONS = {"weighted_sum", "weighted_average", "plain_sum", "product", "formula"}
ALLOWED_NODES = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.UAdd, ast.USub, ast.Constant, ast.Name, ast.Load)


def validate_rule(rule: ScoreRule, bands: list[GradeBand] | None = None) -> ScoreRule:
    if rule.score_min > rule.score_max:
        raise ValueError("score_min must be <= score_max")
    if rule.weight_min > rule.weight_max:
        raise ValueError("weight_min must be <= weight_max")
    if not (rule.weight_min <= rule.weight_default <= rule.weight_max):
        raise ValueError("weight_default must be within weight range")
    if rule.aggregation not in AGGREGATIONS:
        raise ValueError("Unsupported aggregation")
    if rule.aggregation == "formula":
        validate_formula(rule.formula)
    if bands is not None:
        validate_bands(bands)
    return rule


def validate_bands(bands: list[GradeBand]) -> list[GradeBand]:
    if len(bands) > 50:
        raise ValueError("Too many grade bands")
    for band in bands:
        if not isinstance(band.min_percent, Decimal) or not band.min_percent.is_finite():
            raise ValueError("Invalid grade band threshold")
        if not isinstance(band.label, str) or not band.label.strip() or len(band.label) > 32:
            raise ValueError("Grade band labels must be 1-32 characters")
    return bands


def validate_formula(formula: str) -> str:
    if not formula or len(formula) > 200:
        raise ValueError("Invalid formula")
    try:
        tree = ast.parse(formula, mode="eval")
    except SyntaxError as exc:
        raise ValueError("Invalid formula syntax") from exc
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED_NODES):
            raise ValueError("Formula contains unsupported expression")
        if isinstance(node, ast.Name) and node.id not in {"weight", "score"}:
            raise ValueError("Formula may only use weight and score")
        if isinstance(node, ast.Constant) and (
            isinstance(node.value, bool) or not isinstance(node.value, (int, float))
        ):
            raise ValueError("Formula constants must be numbers")
    return formula


def safe_eval_formula(formula: str, weight: Decimal, score: Decimal) -> Decimal:
    validate_formula(formula)
    def _eval(node):
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant):
            return D(node.value)
        if isinstance(node, ast.Name):
            return weight if node.id == "weight" else score
        if isinstance(node, ast.UnaryOp):
            v = _eval(node.operand)
            return v if isinstance(node.op, ast.UAdd) else -v
        if isinstance(node, ast.BinOp):
            left, right = _eval(node.left), _eval(node.right)
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
            if isinstance(node.op, ast.Mult):
                return left * right
            if right == 0:
                raise ValueError("Division by zero in formula")
            return left / right
        raise ValueError("Unsupported formula expression")
    return D(_eval(ast.parse(formula, mode="eval")))


def _normalize_rows(rows: Iterable[RowInput], rule: ScoreRule) -> list[dict]:
    out = []
    for row in rows:
        weight = D(row.weight)
        score = D(row.score)
        if weight < rule.weight_min or weight > rule.weight_max:
            raise ValueError(f"Weight out of range: {weight}")
        if score < rule.score_min or score > rule.score_max:
            raise ValueError(f"Score out of range: {score}")
        out.append({"name": row.name, "description": row.description, "weight": weight, "score": score})
    return out


def grade_for(percent: Decimal, bands: list[GradeBand] | None = None) -> str:
    bands = sorted(bands or DEFAULT_GRADE_SCALE, key=lambda b: b.min_percent, reverse=True)
    for band in bands:
        if percent >= band.min_percent:
            return band.label
    return "F"


def calculate(rows: Iterable[RowInput], rule: ScoreRule, bands: list[GradeBand] | None = None) -> dict:
    validate_rule(rule, bands or DEFAULT_GRADE_SCALE)
    normalized = _normalize_rows(rows, rule)
    items = []
    for row in normalized:
        weighted = row["weight"] * row["score"]
        items.append({"name": row["name"], "description": row["description"], "weight": str(q(row["weight"])), "score": str(q(row["score"])), "weighted": str(q(weighted))})
    if not normalized:
        return {"items": [], "total": "0", "max_possible": "0", "percent": "0", "grade": "F", "count": 0}

    weights = [r["weight"] for r in normalized]
    scores = [r["score"] for r in normalized]
    pairs = list(zip(weights, scores))
    weight_total = sum(weights, Decimal("0"))
    if rule.aggregation == "weighted_sum":
        total = sum((w * s for w, s in pairs), Decimal("0"))
        max_possible = sum((w * rule.score_max for w in weights), Decimal("0"))
    elif rule.aggregation == "weighted_average":
        if weight_total == 0:
            raise ValueError("Total weight cannot be zero for weighted average")
        total = sum((w * s for w, s in pairs), Decimal("0")) / weight_total
        max_possible = rule.score_max
    elif rule.aggregation == "plain_sum":
        total = sum(scores, Decimal("0"))
        max_possible = rule.score_max * Decimal(len(scores))
    elif rule.aggregation == "product":
        total = Decimal("1")
        max_possible = Decimal("1")
        for w, s in pairs:
            total *= (w * s)
            max_possible *= (w * rule.score_max)
    else:
        total = sum((safe_eval_formula(rule.formula, w, s) for w, s in pairs), Decimal("0"))
        max_possible = sum((safe_eval_formula(rule.formula, w, rule.score_max) for w in weights), Decimal("0"))

    if max_possible == 0:
        percent = Decimal("0")
    elif rule.normalize_percent:
        percent = (total / max_possible) * Decimal("100")
    else:
        percent = total
    return {"items": items, "total": str(q(total)), "max_possible": str(q(max_possible)), "percent": str(q(percent)), "grade": grade_for(percent, bands), "count": len(items)}
