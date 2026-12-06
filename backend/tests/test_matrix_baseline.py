"""Compare matrices with frozen scalar results captured before migration."""
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app.matching import assess, match, match_candidates


def decode_value(value):
    """Restore exact dates and decimal budget endpoints in frozen inputs."""
    if set(value) == {"decimal"}:
        return Decimal(value["decimal"])
    if set(value) == {"date"}:
        return date.fromisoformat(value["date"])
    return value


BASELINE = json.loads((Path(__file__).parent / "fixtures" / "matching_baseline.json").read_text(),
                      object_hook=decode_value)


def assert_close(actual, expected):
    """Compare structure and ordering exactly, allowing only numerical roundoff."""
    if isinstance(expected, dict):
        assert actual.keys() == expected.keys()
        for key in expected:
            assert_close(actual[key], expected[key])
    elif isinstance(expected, list):
        assert len(actual) == len(expected)
        for left, right in zip(actual, expected):
            assert_close(left, right)
    elif isinstance(expected, float):
        assert actual == pytest.approx(expected, abs=1e-12, rel=1e-12)
    else:
        assert actual == expected



@pytest.mark.parametrize("scenario", BASELINE)
def test_seeded_baseline(scenario):
    """Preserve scalar directions, explanations, eligibility, and seeded ranking."""
    saved = BASELINE[scenario]
    viewer = saved["viewer"]
    profiles = {0: viewer}
    names = {}
    for candidate in saved["profiles"]:
        person = candidate["answers"]
        profiles[candidate["id"]] = person
        names[candidate["id"]] = candidate["name"]
        expected = saved["pairs"][candidate["key"]]
        assert_close(assess(viewer, person), expected["forward"])
        assert_close(assess(person, viewer), expected["reverse"])
        result = match(viewer, person)
        assert_close(result["mutual_score"] if result else None, expected["mutual_score"])
    results = match_candidates(0, profiles)
    expected_ids = {candidate["id"] for candidate in saved["profiles"]
                    if saved["pairs"][candidate["key"]]["mutual_score"] is not None}
    assert set(results) == expected_ids
    for candidate in saved["profiles"]:
        if candidate["id"] in results:
            expected = saved["pairs"][candidate["key"]]
            result = results[candidate["id"]]
            assert_close(result["viewer_to_candidate"], expected["forward"])
            assert_close(result["candidate_to_viewer"], expected["reverse"])
            assert_close(result["mutual_score"], expected["mutual_score"])
    ranked = sorted(results, key=lambda uid: (-results[uid]["mutual_score"], uid))
    assert [names[uid] for uid in ranked] == saved["ranking"]
