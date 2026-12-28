from decimal import Decimal
import pytest
from core.scoring import ScoreRule, RowInput, GradeBand, calculate, validate_formula, safe_eval_formula


def rule(**kw):
    base = dict(score_min=Decimal('0'), score_max=Decimal('10'), weight_min=Decimal('0'), weight_max=Decimal('10'), weight_default=Decimal('1'), aggregation='weighted_sum', normalize_percent=True, formula='weight*score')
    base.update({k: (Decimal(str(v)) if k.endswith(('min','max','default')) else v) for k,v in kw.items()})
    return ScoreRule(**base)


def test_weighted_sum_and_grade():
    r = rule()
    out = calculate([RowInput('2', '10', 'A'), RowInput('1', '5', 'B')], r)
    assert out['total'] == '25.0000'
    assert out['max_possible'] == '30.0000'
    assert out['percent'] == '83.3333'
    assert out['grade'] == 'B'


def test_weighted_average_handles_zero_weight_error():
    r = rule(aggregation='weighted_average')
    with pytest.raises(ValueError, match='Total weight'):
        calculate([RowInput('0', '10')], r)


def test_plain_sum():
    out = calculate([RowInput('1', '3'), RowInput('1', '7')], rule(aggregation='plain_sum', normalize_percent=True))
    assert out['total'] == '10.0000'
    assert out['percent'] == '50.0000'


def test_product():
    out = calculate([RowInput('1', '2'), RowInput('2', '3')], rule(aggregation='product', score_max='5', weight_max='5'))
    assert out['total'] == '12.0000'  # (1*2)*(2*3)
    assert out['max_possible'] == '50.0000'  # (1*5)*(2*5)


def test_formula_safe_and_variables_only():
    out = calculate([RowInput('2', '5')], rule(aggregation='formula', formula='(weight * score) + 1'))
    assert out['total'] == '11.0000'
    with pytest.raises(ValueError):
        validate_formula('__import__("os").system("x")')
    with pytest.raises(ValueError):
        safe_eval_formula('score / weight', Decimal('0'), Decimal('1'))


def test_range_validation():
    with pytest.raises(ValueError):
        calculate([RowInput('1', '11')], rule())
    with pytest.raises(ValueError):
        calculate([RowInput('-1', '1')], rule(weight_min='0'))


def test_empty_table():
    out = calculate([], rule())
    assert out['count'] == 0
    assert out['grade'] == 'F'


def test_custom_grade_scale():
    bands = [GradeBand(Decimal('50'), 'PASS'), GradeBand(Decimal('0'), 'FAIL')]
    out = calculate([RowInput('1', '5')], rule(score_max='10'), bands)
    assert out['grade'] == 'PASS'


def test_unnormalized_percent_uses_raw_total():
    out = calculate([RowInput('2', '10'), RowInput('1', '5')], rule(normalize_percent=False))
    assert out['total'] == '25.0000'
    assert out['percent'] == '25.0000'


def test_malformed_bands_and_bool_constants_rejected():
    with pytest.raises(ValueError):
        calculate([RowInput('1', '5')], rule(), [GradeBand(Decimal('50'), '')])
    with pytest.raises(ValueError):
        validate_formula('True + score')
