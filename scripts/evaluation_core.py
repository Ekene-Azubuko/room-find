"""Shared fixtures, blind requests, and tie-aware roommate evaluation metrics."""
from collections import Counter
from copy import deepcopy
from datetime import date
from decimal import Decimal
from itertools import combinations
import json
import math
from pathlib import Path
import random
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.matching import HOUSING_FLAGS, assess, match_candidates, normalize_location
from app.preferences.questions import QUESTIONS

FIXTURE_PATH = ROOT / "backend/tests/fixtures/matching_baseline.json"
TIE_TOLERANCE = 1e-9  # Absolute tolerance on the unrounded 0–100 mutual scale.
SCENARIOS = {
    "baseline": {},
    "different_noise_preference": {"lifestyle.noise.roommate_answer": "4"},
    "viewer_with_pet": {"lifestyle.pets.own_answer": "has_pets"},
    "firm_budget": {"housing.budget_is_requirement": True},
    "competing_flexible_preferences": {
        "lifestyle.noise.roommate_answer": "4", "housing.move_in_date": date(2027, 6, 15),
        "housing.lease_months": 9,
    },
}
PARTICIPANT_PROMPT = """You are the person described in the viewer questionnaire. You are deciding which potential roommates you would contact first.

First, identify anyone you would rule out because one person’s stated must-have conflicts with the other person’s answer. Identify whose requirement creates the conflict. If a required answer is missing, identify the candidate as unconfirmed.

Then rank the remaining candidates in the order you would contact them. You may tie candidates when the available information gives you no reason to prefer one. Account for what you want and what each candidate wants from a roommate.

Briefly explain your first choice and the hardest tradeoff you made. Cite the questionnaire answers that mattered. If you assume one flexible preference matters more than another, or that a candidate might compromise, say so."""


def json_value(value):
    """Serialize exact questionnaire values without losing decimal digits or dates."""
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"Unsupported JSON value: {type(value).__name__}")


def decode_fixture(value):
    """Restore the repository fixture's exact dates and Decimal budget endpoints."""
    if set(value) == {"decimal"}:
        return Decimal(value["decimal"])
    if set(value) == {"date"}:
        return date.fromisoformat(value["date"])
    return value


def load_profiles():
    """Load the original stored viewer and six candidates from the shared repo fixture."""
    baseline = json.loads(FIXTURE_PATH.read_text(), object_hook=decode_fixture)["baseline"]
    candidates = deepcopy(baseline["profiles"])
    if [person["name"] for person in candidates] != ["Avery", "Blake", "Casey", "Drew", "Ellis", "Frankie"]:
        raise ValueError("The evaluation requires the six original seeded candidates in fixture order.")
    return deepcopy(baseline["viewer"]), candidates


def scenario_viewer(baseline, overrides):
    """Apply explicit dotted-path overrides to a fresh baseline copy."""
    viewer = deepcopy(baseline)
    for path, value in overrides.items():
        parts = path.split(".")
        target = viewer
        for part in parts[:-1]:
            target = target[part]
        if parts[-1] not in target:
            raise ValueError(f"Unknown questionnaire override: {path}")
        target[parts[-1]] = value
    return viewer


def score_tiers(ranking, candidates):
    """Group sorted unrounded scores within an absolute tolerance of each tier leader."""
    tiers = []
    for uid in ranking:
        score = candidates[uid]["mutual_score"]
        if not tiers or not math.isclose(score, candidates[tiers[-1][0]]["mutual_score"],
                                         abs_tol=TIE_TOLERANCE, rel_tol=0):
            tiers.append([])
        tiers[-1].append(uid)
    return tiers


def app_recommendations(viewer, candidates):
    """Call the endpoint's real scorer and use its assessments for exclusion diagnostics."""
    profiles = {0: viewer, **{person["id"]: person["answers"] for person in candidates}}
    matches = match_candidates(0, profiles)
    ranking = sorted(matches, key=lambda uid: (-matches[uid]["mutual_score"], uid))
    rows = {}
    for person in candidates:
        uid, other = person["id"], person["answers"]
        forward, reverse = assess(viewer, other), assess(other, viewer)
        reasons = []
        city_a = normalize_location(viewer["housing"].get("city"))
        city_b = normalize_location(other["housing"].get("city"))
        if not city_a or not city_b:
            reasons.append({"owner": "both", "field": "city", "kind": "missing", "score": None})
        elif city_a != city_b:
            reasons.append({"owner": "both", "field": "city", "kind": "conflict", "score": 0})
        for owner, direction in (("viewer", forward), ("candidate", reverse)):
            for field in direction["fields"]:
                if field["is_requirement"] and field["status"] not in {"passed", "no_preference"}:
                    reasons.append({"owner": owner, "field": field["field"],
                                    "kind": field["status"], "score": field["score"]})
        if any(item["kind"] == "conflict" for item in reasons):
            status = "excluded"
        elif reasons:
            status = "unconfirmed"
        elif forward["score"] is None or reverse["score"] is None:
            status = "unscored"
        else:
            status = "eligible"
        if (uid in matches) != (status == "eligible"):
            raise RuntimeError(f"Scorer and diagnostic eligibility disagree for {person['name']}.")
        rows[str(uid)] = {"id": uid, "name": person["name"], "status": status,
                          "viewer_to_candidate": forward, "candidate_to_viewer": reverse,
                          "mutual_score": matches[uid]["mutual_score"] if uid in matches else None,
                          "exclusion_reasons": reasons}
    ranking = [str(uid) for uid in ranking]
    return {"ranking": ranking, "tiers": score_tiers(ranking, rows), "candidates": rows}


def blind_request(viewer, candidates, seed):
    """Shuffle neutral identifiers and presentation without leaking researcher metadata."""
    rng = random.Random(seed)
    shuffled = list(candidates)
    rng.shuffle(shuffled)
    mapping = {f"C{index:02d}": str(person["id"]) for index, person in enumerate(shuffled, 1)}
    presented = [{"candidate_id": code, "questionnaire": person["answers"]}
                 for code, person in zip(mapping, shuffled)]
    rng.shuffle(presented)
    data = {
        "definitions": {
            "Must-have": "A stated requirement; is_requirement=true applies to that person's roommate preference.",
            "Flexible": "A preference, not a stated requirement; is_requirement=false.",
            "no_preference": "No preference is stated for this roommate characteristic.",
            "null": "An answer is missing; do not infer it.",
            "housing": "Housing answers describe the person's intended shared housing plan; budgets are in USD.",
            "guest_bands": "never, less_than_weekly, 1_2, 3_4, 5_7 mean weekly frequency bands; daytime_visitors uses days and overnight_guests uses nights.",
            "noise": "1 is quietest; 5 is loudest.",
            "roommate_dynamic": "independent, friendly, close_friends describe the desired social atmosphere.",
        },
        "questionnaire_choices": [{"field": q["question_key"], "actual_choices": q["own_answers"],
                                   "preference_choices": q["roommate_answers"]} for q in QUESTIONS],
        "viewer_questionnaire": viewer, "candidates": presented,
    }
    # Round-trip removes Python-specific date/Decimal objects before sending JSON.
    data = json.loads(json.dumps(data, default=json_value))
    messages = [{"role": "user", "content": PARTICIPANT_PROMPT + "\n\n" + json.dumps(data, ensure_ascii=False)}]
    return messages, mapping, [person["candidate_id"] for person in presented]


def object_schema(properties):
    """Build a strict structured-output object with all listed properties required."""
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


def response_schema():
    """Describe the participant response without prescribing any ranking or exclusion."""
    text = {"type": "string"}
    ids = {"type": "string", "enum": [f"C{i:02d}" for i in range(1, 7)]}
    return object_schema({
        "ranked_tiers": {"type": "array", "items": {"type": "array", "items": ids}},
        "excluded": {"type": "array", "items": object_schema({
            "candidate_id": ids, "requirement_owner": {"type": "string", "enum": ["viewer", "candidate"]},
            "field": text, "reason": text})},
        "unconfirmed": {"type": "array", "items": object_schema({"candidate_id": ids, "missing_information": text})},
        "first_choice_reason": text, "hardest_tradeoff": text,
        "assumptions": {"type": "array", "items": text},
    })


def validate_response(value, candidate_ids):
    """Reject malformed responses and require every supplied candidate exactly once."""
    required = set(response_schema()["required"])
    if not isinstance(value, dict) or set(value) != required:
        raise ValueError("Response must contain exactly the six required fields.")
    for key in ("ranked_tiers", "excluded", "unconfirmed", "assumptions"):
        if not isinstance(value[key], list):
            raise ValueError(f"{key} must be a list.")
    for key in ("first_choice_reason", "hardest_tradeoff"):
        if not isinstance(value[key], str):
            raise ValueError(f"{key} must be text.")
    if not all(isinstance(item, str) for item in value["assumptions"]):
        raise ValueError("assumptions must contain only text.")
    seen = []
    for tier in value["ranked_tiers"]:
        if not isinstance(tier, list) or not tier or not all(isinstance(uid, str) for uid in tier):
            raise ValueError("Ranking tiers must be nonempty lists of IDs.")
        seen.extend(tier)
    for key, fields in (("excluded", {"candidate_id", "requirement_owner", "field", "reason"}),
                        ("unconfirmed", {"candidate_id", "missing_information"})):
        for item in value[key]:
            if not isinstance(item, dict) or set(item) != fields:
                raise ValueError(f"Malformed {key} entry.")
            if not all(isinstance(item[field], str) and item[field].strip() for field in fields):
                raise ValueError(f"{key} entries require nonempty text.")
            if key == "excluded" and item["requirement_owner"] not in {"viewer", "candidate"}:
                raise ValueError("requirement_owner must be viewer or candidate.")
            seen.append(item["candidate_id"])
    if Counter(seen) != Counter(list(candidate_ids)):
        raise ValueError("Every supplied candidate must appear exactly once; no invented IDs.")
    return value


def canonical_response(parsed, mapping):
    """Map neutral IDs back to fixture IDs without changing the saved raw answer."""
    result = deepcopy(parsed)
    result["ranked_tiers"] = [[mapping[uid] for uid in tier] for tier in parsed["ranked_tiers"]]
    for key in ("excluded", "unconfirmed"):
        for item in result[key]:
            item["candidate_id"] = mapping[item["candidate_id"]]
    return result


def tier_positions(tiers):
    """Return a candidate's ordinal tier without breaking ties by display order."""
    return {uid: position for position, tier in enumerate(tiers) for uid in tier}


def pair_order(positions, first, second):
    """Return -1, 0, or 1 for a pair ranked in strict order or tied."""
    difference = positions[first] - positions[second]
    return (difference > 0) - (difference < 0)


def compare_run(app, agent):
    """Compare three-way eligibility and pair orders, preserving every kind of tie."""
    agent_status = {uid: "eligible" for tier in agent["ranked_tiers"] for uid in tier}
    for key in ("excluded", "unconfirmed"):
        agent_status.update({item["candidate_id"]: key for item in agent[key]})
    disagreements = [{"id": uid, "app": item["status"], "agent": agent_status[uid]}
                     for uid, item in app["candidates"].items() if item["status"] != agent_status[uid]]
    app_positions, agent_positions = tier_positions(app["tiers"]), tier_positions(agent["ranked_tiers"])
    counts = dict.fromkeys(("same_order", "reverse_order", "agent_only_tie", "app_only_tie", "both_tie"), 0)
    pairs = []
    for first, second in combinations(sorted(set(app_positions) & set(agent_positions)), 2):
        a, b = pair_order(app_positions, first, second), pair_order(agent_positions, first, second)
        if a == 0 and b == 0:
            kind = "both_tie"
        elif a == 0:
            kind = "app_only_tie"
        elif b == 0:
            kind = "agent_only_tie"
        else:
            kind = "same_order" if a == b else "reverse_order"
        counts[kind] += 1
        pairs.append({"first": first, "second": second, "app_order": a, "agent_order": b, "kind": kind})
    denominator = counts["same_order"] + counts["reverse_order"]
    app_top = app["tiers"][0] if app["tiers"] else []
    agent_top = agent["ranked_tiers"][0] if agent["ranked_tiers"] else []
    return {"eligibility_disagreements": disagreements, "app_top": app_top, "agent_top": agent_top,
            "top_intersection": sorted(set(app_top) & set(agent_top)),
            "top_overlap": bool(set(app_top) & set(agent_top)) if app_top and agent_top else None,
            "pair_counts": counts, "strict_pair_denominator": denominator,
            "pairwise_agreement": counts["same_order"] / denominator if denominator else None,
            "pairs": pairs}


def ranking_stability(agents, candidate_ids):
    """Count top-tier appearances and pairs whose observed order changes across valid repeats."""
    counts = {uid: 0 for uid in candidate_ids}
    positions = []
    for agent in agents:
        for uid in agent["ranked_tiers"][0] if agent["ranked_tiers"] else []:
            counts[uid] += 1
        positions.append(tier_positions(agent["ranked_tiers"]))
    changing = []
    for first, second in combinations(candidate_ids, 2):
        observations = [pair_order(pos, first, second) if first in pos and second in pos else None for pos in positions]
        if len({order for order in observations if order is not None}) > 1:
            changing.append({"first": first, "second": second, "orders": observations})
    return {"valid_repeats": len(agents), "top_counts": counts, "changing_pairs": changing}
