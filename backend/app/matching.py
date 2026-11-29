"""Pure comparisons of saved housing plans and directional lifestyle preferences."""
from decimal import Decimal

from .preferences.questions import QUESTIONS, QUESTIONS_BY_KEY

HOUSING_FLAGS = {
    "neighborhood": "neighborhood_is_requirement",
    "budget": "budget_is_requirement",
    "move_in_date": "move_in_is_requirement",
    "lease_months": "lease_is_requirement",
}


def normalize_location(value):
    """Ignore capitalization and surrounding or repeated whitespace in locations."""
    return " ".join((value or "").casefold().split())


def housing_fit(field, first, second):
    """Score one housing plan comparison, returning None when it is unknown."""
    if field == "budget":
        bounds = [first.get("budget_min"), first.get("budget_max"),
                  second.get("budget_min"), second.get("budget_max")]
        if any(value is None for value in bounds):
            return None
        low_a, high_a, low_b, high_b = bounds
        gap = max(Decimal(0), low_a - high_b, low_b - high_a)
        return float(max(Decimal(0), Decimal(1) - gap / Decimal(200)))
    left, right = first.get(field), second.get(field)
    if left is None or right is None:
        return None
    if field == "neighborhood":
        left, right = normalize_location(left), normalize_location(right)
        return float(left == right) if left and right else None
    if field == "move_in_date":
        return max(0.0, 1 - abs((left - right).days) / 28)
    if field == "lease_months":
        return min(left, right) / max(left, right)
    raise ValueError(f"Unknown housing field: {field}")


def lifestyle_fit(key, preference, answer):
    """Compare a roommate preference with a personal answer in questionnaire order."""
    question = QUESTIONS_BY_KEY[key]
    if (preference == "no_preference" or preference not in question["roommate_answers"]
            or answer not in question["own_answers"]):
        return None
    levels = question["own_answers"]
    if key in {"cleanliness", "noise", "roommate_dynamic"}:
        return 1 - abs(levels.index(preference) - levels.index(answer)) / (len(levels) - 1)
    if key in {"daytime_visitors", "overnight_guests"}:
        excess = max(0, levels.index(answer) - levels.index(preference))
        return max(0.0, 1 - 0.25 * excess)
    if key == "smoking" and preference == "outside_only":
        return float(answer in {"non_smoker", "outside_only"})
    # The older general guests question has no weekly maximum semantics.
    return float(preference == answer)


def field_result(section, field, score, required, no_preference=False):
    """Explain whether a comparison is assessed, skipped, or blocks eligibility."""
    if no_preference:
        status = "no_preference"
    elif score is None:
        status = "missing"
    elif required:
        status = "passed" if score == 1 else "conflict"
    else:
        status = "assessed"
    return {"section": section, "field": field, "score": score,
            "is_requirement": required, "status": status,
            "included_in_average": not required and status == "assessed"}


def assess(person, other):
    """Check one person's requirements and average their known flexible fields."""
    housing, other_housing = person["housing"], other["housing"]
    fields = [field_result("housing", field, housing_fit(field, housing, other_housing),
                           bool(housing.get(flag))) for field, flag in HOUSING_FLAGS.items()]
    for question in QUESTIONS:
        key = question["question_key"]
        own = person["lifestyle"].get(key, {})
        candidate = other["lifestyle"].get(key, {})
        preference = own.get("roommate_answer")
        result = field_result("lifestyle", key,
                              lifestyle_fit(key, preference, candidate.get("own_answer")),
                              bool(own.get("is_requirement")), preference == "no_preference")
        result.update(preference=preference, personal_answer=candidate.get("own_answer"))
        fields.append(result)
    eligible = all(not item["is_requirement"] or item["status"] in {"passed", "no_preference"}
                   for item in fields)
    scores = [item["score"] for item in fields if item["included_in_average"]]
    return {"requirements_passed": eligible,
            "score": sum(scores) / len(scores) if scores else None,
            "assessed_flexible_count": len(scores), "fields": fields}


def match(viewer, candidate):
    """Return mutual and directional scores only for eligible, assessable pairs."""
    city = normalize_location(viewer["housing"].get("city"))
    if not city or city != normalize_location(candidate["housing"].get("city")):
        return None
    viewer_to_candidate = assess(viewer, candidate)
    candidate_to_viewer = assess(candidate, viewer)
    directions = (viewer_to_candidate, candidate_to_viewer)
    if any(not direction["requirements_passed"] or direction["score"] is None
           for direction in directions):
        return None
    a, b = (direction["score"] for direction in directions)
    mutual = 200 * (a * b) / (a + b) if a > 0 and b > 0 else 0.0
    return {"mutual_score": mutual, "viewer_to_candidate": viewer_to_candidate,
            "candidate_to_viewer": candidate_to_viewer}
