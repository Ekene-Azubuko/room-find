"""Encoding and batch invariants for questionnaire matrix scoring."""
from copy import deepcopy
from decimal import Decimal

import numpy as np
import pytest

from app.matching import assess, build_matrices, match, match_candidates
from test_matching import person


def test_encoding_and_exact_housing_columns():
    """One-hot answers share field columns with exact preference credit values."""
    viewer, candidate = person(), person()
    viewer["lifestyle"]["noise"] = {"own_answer": "2", "roommate_answer": "2"}
    candidate["lifestyle"]["noise"] = {"own_answer": "4", "roommate_answer": "2"}
    viewer["housing"].update(budget_min=Decimal("900.01"), budget_max=Decimal("1500.01"))
    candidate["housing"].update(budget_min=Decimal("1500.02"), budget_max=Decimal("1800.02"))
    matrices = build_matrices({42: viewer, 9: candidate})
    assert matrices["row_by_id"] == {42: 0, 9: 1}
    noise = next(group for group in matrices["groups"] if group["field"] == "noise")
    np.testing.assert_array_equal(matrices["P"][0, noise["columns"]], [.75, 1, .75, .5, .25])
    np.testing.assert_array_equal(matrices["A"][1, noise["columns"]], [0, 0, 0, 1, 0])
    budget = next(group for group in matrices["groups"] if group["field"] == "budget")
    assert budget["values"][0] == (Decimal("900.01"), Decimal("1500.01"))
    assert matrices["P"][0, budget["columns"]][1] == pytest.approx(.99995)
    for index, group in enumerate(matrices["groups"]):
        assert matrices["A"][0, group["columns"]].sum() == int(matrices["known"][0, index])


def test_required_one_way_and_candidate_only_conflict():
    """Guest ceilings can pass below the maximum and remain flexible in reverse."""
    viewer, candidate = person(), person()
    viewer["lifestyle"]["overnight_guests"] = {
        "own_answer": "never", "roommate_answer": "1_2", "is_requirement": True}
    candidate["lifestyle"]["overnight_guests"] = {
        "own_answer": "never", "roommate_answer": "1_2", "is_requirement": False}
    result = match(viewer, candidate)
    assert result["viewer_to_candidate"]["assessed_flexible_count"] == 1
    assert result["candidate_to_viewer"]["assessed_flexible_count"] == 2
    candidate["lifestyle"]["pets"] = {"roommate_answer": "no_pets", "is_requirement": True}
    assert match(viewer, candidate) is None  # Missing required personal answer.
    viewer["lifestyle"]["pets"] = {"own_answer": "has_pets"}
    assert match(viewer, candidate) is None  # Conflict exists only in reverse.


def test_masks_distinguish_no_preference_missing_and_zero():
    """Known zero adds denominator weight while missing and unrestricted do not."""
    viewer, candidate = person(), person()
    viewer["lifestyle"] = {
        "noise": {"roommate_answer": "no_preference"},
        "pets": {"roommate_answer": "no_pets"},
        "sleep_schedule": {"roommate_answer": "early"},
    }
    candidate["lifestyle"] = {"noise": {"own_answer": "4"}, "sleep_schedule": {"own_answer": "late"}}
    result = assess(viewer, candidate)
    assert result["score"] == .5
    assert result["assessed_flexible_count"] == 2
    viewer["housing"] = {}
    assert assess(viewer, candidate)["score"] == 0
    candidate["lifestyle"].pop("sleep_schedule")
    assert assess(viewer, candidate)["score"] is None


def test_batch_reordering_and_swapping():
    """Explicit user IDs keep scores attached across row orders and viewer swaps."""
    viewer, first, second = person(), person(), person()
    viewer["lifestyle"]["noise"] = {"own_answer": "2", "roommate_answer": "2"}
    first["lifestyle"]["noise"] = {"own_answer": "4", "roommate_answer": "2"}
    second["lifestyle"]["noise"] = {"own_answer": "5", "roommate_answer": "no_preference"}
    profiles = {81: viewer, 7: first, 23: second}
    results = match_candidates(81, profiles)
    assert results == match_candidates(81, {23: second, 7: first, 81: viewer})
    for uid in (7, 23):
        reverse = match_candidates(uid, profiles)[81]
        assert reverse["viewer_to_candidate"] == results[uid]["candidate_to_viewer"]
        assert reverse["candidate_to_viewer"] == results[uid]["viewer_to_candidate"]
        assert reverse["mutual_score"] == results[uid]["mutual_score"]
    assert 81 not in results
    assert match_candidates(81, {81: viewer}) == {}
    other_city = deepcopy(first)
    other_city["housing"]["city"] = "Boston"
    assert match_candidates(81, {81: viewer, 7: other_city}) == {}
