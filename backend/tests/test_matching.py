from copy import deepcopy
from datetime import date
from decimal import Decimal

import pytest

from app.matching import assess, housing_fit, lifestyle_fit, match
from app.preferences.questions import QUESTIONS


def person():
    """Build a sparse saved-answer mapping with one assessable housing field."""
    return {"housing": {"city": "New York", "lease_months": 12}, "lifestyle": {}}


@pytest.mark.parametrize("field,left,right,expected", [
    ("budget", {"budget_min": Decimal("900"), "budget_max": Decimal("1500")},
     {"budget_min": Decimal("1500"), "budget_max": Decimal("1900")}, 1),
    ("budget", {"budget_min": Decimal("900"), "budget_max": Decimal("1500")},
     {"budget_min": Decimal("1600"), "budget_max": Decimal("1900")}, 0.5),
    ("budget", {"budget_min": Decimal("0"), "budget_max": Decimal("0")},
     {"budget_min": Decimal("200"), "budget_max": Decimal("300")}, 0),
    ("move_in_date", {"move_in_date": date(2027, 1, 1)}, {"move_in_date": date(2027, 1, 15)}, 0.5),
    ("move_in_date", {"move_in_date": date(2027, 1, 1)}, {"move_in_date": date(2027, 2, 1)}, 0),
    ("lease_months", {"lease_months": 9}, {"lease_months": 12}, 0.75),
    ("neighborhood", {"neighborhood": "  LOWER  East Side "}, {"neighborhood": "lower east side"}, 1),
    ("neighborhood", {"neighborhood": "Astoria"}, {"neighborhood": "Greenpoint"}, 0),
    ("budget", {"budget_min": Decimal("900")}, {"budget_max": Decimal("1500")}, None),
])
def test_housing_rules(field, left, right, expected):
    """Housing uses inclusive ranges, exact dates, and symmetric comparisons."""
    assert housing_fit(field, left, right) == expected
    assert housing_fit(field, right, left) == expected


@pytest.mark.parametrize("key,preference,answer,expected", [
    ("cleanliness", "very_tidy", "relaxed", 0),
    ("cleanliness", "very_tidy", "tidy", 0.75),
    ("noise", "1", "3", 0.5),
    ("roommate_dynamic", "independent", "friendly", 0.5),
    ("overnight_guests", "3_4", "less_than_weekly", 1),
    ("overnight_guests", "1_2", "5_7", 0.5),
    ("daytime_visitors", "never", "5_7", 0),
    ("sleep_schedule", "flexible", "early", 0),
    ("sleep_schedule", "flexible", "flexible", 1),
    ("pets", "no_pets", "has_pets", 0),
    ("pets", "no_pets", "no_pets", 1),
    ("smoking", "outside_only", "non_smoker", 1),
    ("smoking", "outside_only", "outside_only", 1),
    ("smoking", "outside_only", "smoker", 0),
    ("smoking", "non_smoker", "outside_only", 0),
    ("guests", "rarely", "often", 0),
])
def test_lifestyle_rules(key, preference, answer, expected):
    """Questionnaire order and directional acceptance rules determine field scores."""
    assert lifestyle_fit(key, preference, answer) == expected


def test_missing_no_preference_and_zero_are_distinct():
    """Unknown and unrestricted answers are omitted while known zero remains weighted."""
    viewer, candidate = person(), person()
    viewer["lifestyle"] = {
        "noise": {"roommate_answer": "no_preference"},
        "pets": {"roommate_answer": "no_pets"},
        "sleep_schedule": {"roommate_answer": "early"},
    }
    candidate["lifestyle"] = {"sleep_schedule": {"own_answer": "late"}}
    result = assess(viewer, candidate)
    assert result["score"] == 0.5
    assert result["assessed_flexible_count"] == 2
    fields = {item["field"]: item for item in result["fields"]}
    assert fields["noise"]["status"] == "no_preference"
    assert fields["pets"]["status"] == "missing"
    assert fields["sleep_schedule"]["score"] == 0
    assert fields["sleep_schedule"]["included_in_average"]
    assert [item["field"] for item in result["fields"] if item["section"] == "lifestyle"] == [
        question["question_key"] for question in QUESTIONS]


def test_reverse_direction_and_harmonic_mean():
    """Reversal swaps directional results and keeps the same harmonic mutual score."""
    viewer, candidate = person(), person()
    viewer["lifestyle"]["sleep_schedule"] = {"own_answer": "early", "roommate_answer": "late"}
    candidate["lifestyle"]["sleep_schedule"] = {"own_answer": "early", "roommate_answer": "no_preference"}
    forward, reverse = match(viewer, candidate), match(candidate, viewer)
    assert forward["viewer_to_candidate"]["score"] == 0.5
    assert forward["candidate_to_viewer"]["score"] == 1
    assert forward["viewer_to_candidate"] == reverse["candidate_to_viewer"]
    assert forward["candidate_to_viewer"] == reverse["viewer_to_candidate"]
    assert forward["mutual_score"] == pytest.approx(200 / 3)
    assert forward["mutual_score"] == reverse["mutual_score"]


@pytest.mark.parametrize("answer", [None, "has_pets", "no_pets"])
def test_requirements_exclude_unknown_and_conflict(answer):
    """Only verified full credit passes a requirement, which never adds weight."""
    viewer, candidate = person(), person()
    viewer["lifestyle"]["pets"] = {"roommate_answer": "no_pets", "is_requirement": True}
    candidate["lifestyle"]["pets"] = {"own_answer": answer}
    result = match(viewer, candidate)
    if answer == "no_pets":
        assert result["viewer_to_candidate"]["assessed_flexible_count"] == 1
        assert result["mutual_score"] == 100
    else:
        assert result is None
        assert match(candidate, viewer) is None


def test_no_flexible_fields_and_valid_zero():
    """An empty directional average is unscored but an assessed zero is returned."""
    viewer, candidate = person(), person()
    viewer["housing"]["lease_is_requirement"] = True
    assert match(viewer, candidate) is None
    viewer["housing"] = {"city": "New York", "neighborhood": "Astoria"}
    candidate["housing"] = {"city": "New York", "neighborhood": "Greenpoint"}
    assert match(viewer, candidate)["mutual_score"] == 0
    candidate["housing"]["city"] = None
    assert match(viewer, candidate) is None


@pytest.mark.parametrize("field,flag,value", [
    ("neighborhood", "neighborhood_is_requirement", "Astoria"),
    ("budget_max", "budget_is_requirement", Decimal("1500")),
    ("move_in_date", "move_in_is_requirement", date(2027, 1, 1)),
    ("lease_months", "lease_is_requirement", 12),
])
def test_housing_requirement_mapping(field, flag, value):
    """Every housing flag checks its own field and blocks an unknown comparison."""
    viewer = person()
    viewer["housing"].update(neighborhood="Astoria", budget_min=Decimal("900"),
                             budget_max=Decimal("1500"), move_in_date=date(2027, 1, 1))
    candidate = deepcopy(viewer)
    viewer["housing"][flag] = True
    assert match(viewer, candidate) is not None
    candidate["housing"][field] = None
    assert match(viewer, candidate) is None
    candidate["housing"][field] = value
    candidate["housing"]["city"] = "  NEW   YORK "
    assert match(viewer, candidate) is not None
