"""Pure comparisons of saved housing plans and directional lifestyle preferences."""
from decimal import Decimal

import numpy as np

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


def housing_value(field, housing):
    """Return an exact, normalized housing value or None for an incomplete answer."""
    if field == "budget":
        bounds = (housing.get("budget_min"), housing.get("budget_max"))
        return None if None in bounds else bounds
    value = housing.get(field)
    if field == "neighborhood":
        return normalize_location(value) or None
    return value


def housing_answer(field, value):
    """Expand one housing column value for the existing field comparison helper."""
    if field == "budget":
        return dict(zip(("budget_min", "budget_max"), value))
    return {field: value}


def build_matrices(profiles):
    """Encode ID-keyed profiles into shared field columns and field-level masks."""
    user_ids = list(profiles)
    groups = []
    column_count = 0
    for field in [*HOUSING_FLAGS, *QUESTIONS_BY_KEY]:
        section = "housing" if field in HOUSING_FLAGS else "lifestyle"
        if section == "housing":
            values = sorted({value for person in profiles.values()
                             if (value := housing_value(field, person["housing"])) is not None})
        else:
            values = QUESTIONS_BY_KEY[field]["own_answers"]
        groups.append({"section": section, "field": field, "values": values,
                       "columns": slice(column_count, column_count + len(values))})
        column_count += len(values)
    shape = (len(user_ids), len(groups))
    preferences = np.zeros((len(user_ids), column_count))
    actual = np.zeros_like(preferences)
    known = np.zeros(shape, dtype=bool)
    specific = np.zeros(shape, dtype=bool)
    required = np.zeros(shape, dtype=bool)
    no_preference = np.zeros(shape, dtype=bool)
    for row, person in enumerate(profiles.values()):
        for index, group in enumerate(groups):
            field, values, columns = group["field"], group["values"], group["columns"]
            if group["section"] == "housing":
                answer = housing_value(field, person["housing"])
                required[row, index] = bool(person["housing"].get(HOUSING_FLAGS[field]))
                specific[row, index] = answer is not None
                fits = [housing_fit(field, person["housing"], housing_answer(field, value))
                        for value in values]
            else:
                saved = person["lifestyle"].get(field, {})
                answer, preference = saved.get("own_answer"), saved.get("roommate_answer")
                required[row, index] = bool(saved.get("is_requirement"))
                no_preference[row, index] = preference == "no_preference"
                specific[row, index] = (preference in QUESTIONS_BY_KEY[field]["roommate_answers"]
                                        and preference != "no_preference")
                fits = [lifestyle_fit(field, preference, value) for value in values]
            preferences[row, columns] = [fit if fit is not None else 0 for fit in fits]
            if answer in values:
                known[row, index] = True
                actual[row, columns.start + values.index(answer)] = 1
    flexible = specific & ~required & ~no_preference
    flexible_preferences = preferences.copy()
    for index, group in enumerate(groups):
        flexible_preferences[:, group["columns"]] *= flexible[:, index, None]
    return {"user_ids": user_ids, "row_by_id": {uid: row for row, uid in enumerate(user_ids)},
            "profiles": list(profiles.values()), "groups": groups,
            "P": preferences, "A": actual, "P_flexible": flexible_preferences,
            "known": known, "specific": specific, "required": required,
            "no_preference": no_preference, "flexible": flexible}


def matrix_direction(matrices, viewer_row, candidate_row, total):
    """Explain encoded field fits and normalize a matrix-computed directional sum."""
    fields = []
    for index, group in enumerate(matrices["groups"]):
        score = None
        if matrices["specific"][viewer_row, index] and matrices["known"][candidate_row, index]:
            columns = group["columns"]
            score = float(matrices["P"][viewer_row, columns] @ matrices["A"][candidate_row, columns])
        item = field_result(group["section"], group["field"], score,
                            bool(matrices["required"][viewer_row, index]),
                            bool(matrices["no_preference"][viewer_row, index]))
        if group["section"] == "lifestyle":
            field = group["field"]
            item.update(
                preference=matrices["profiles"][viewer_row]["lifestyle"].get(field, {}).get("roommate_answer"),
                personal_answer=matrices["profiles"][candidate_row]["lifestyle"].get(field, {}).get("own_answer"))
        fields.append(item)
    count = int(np.count_nonzero(matrices["flexible"][viewer_row] & matrices["known"][candidate_row]))
    eligible = all(not item["is_requirement"] or item["status"] in {"passed", "no_preference"}
                   for item in fields)
    return {"requirements_passed": eligible, "score": float(total) / count if count else None,
            "assessed_flexible_count": count, "fields": fields}


def match_candidates(viewer_id, profiles, *, include_conflicts=False):
    """Score both directions, optionally retaining known conflicts for Discover."""
    viewer = profiles[viewer_id]
    city = normalize_location(viewer["housing"].get("city"))
    pool = {uid: person for uid, person in profiles.items()
            if uid == viewer_id or (city and normalize_location(person["housing"].get("city")) == city)}
    matrices = build_matrices(pool)
    viewer_row = matrices["row_by_id"][viewer_id]
    candidate_ids = [uid for uid in pool if uid != viewer_id]
    rows = [matrices["row_by_id"][uid] for uid in candidate_ids]
    # Two vector products avoid building an unnecessary all-users score matrix.
    forward = matrices["P_flexible"][viewer_row] @ matrices["A"][rows].T
    reverse = matrices["P_flexible"][rows] @ matrices["A"][viewer_row]
    results = {}
    for index, uid in enumerate(candidate_ids):
        first = matrix_direction(matrices, viewer_row, rows[index], forward[index])
        second = matrix_direction(matrices, rows[index], viewer_row, reverse[index])
        if first["score"] is None or second["score"] is None:
            continue
        if not (first["requirements_passed"] and second["requirements_passed"]):
            # An unknown requirement cannot be treated as a confirmed mismatch.
            if not include_conflicts or any(
                field["is_requirement"] and field["status"] == "missing"
                for direction in (first, second) for field in direction["fields"]
            ):
                continue
        a, b = first["score"], second["score"]
        mutual = 200 * (a * b) / (a + b) if a > 0 and b > 0 else 0.0
        results[uid] = {"mutual_score": mutual, "viewer_to_candidate": first,
                        "candidate_to_viewer": second}
    return results


def assess(person, other):
    """Expose one matrix-backed directional assessment for pairwise callers."""
    matrices = build_matrices({0: person, 1: other})
    total = matrices["P_flexible"][0] @ matrices["A"][1]
    return matrix_direction(matrices, 0, 1, total)


def match(viewer, candidate, *, include_conflicts=False):
    """Apply the same requirement policy to a single pair as to the batch."""
    return match_candidates(0, {0: viewer, 1: candidate}, include_conflicts=include_conflicts).get(1)
