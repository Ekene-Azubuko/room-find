"""Synthetic questionnaires and a read-only adapter over the production matcher."""
from werkzeug.exceptions import BadRequest
from evaluation_core import app_recommendations
from app.preferences.questions import QUESTIONS_BY_KEY
from app.preferences.validation import housing_changes, lifestyle_answer, validate_housing_state
from app.matching import build_matrices, HOUSING_FLAGS

NAMES = ["Sofia", "Maya", "Avery", "Noah", "Casey"]


def samples():
    """Create independent fictional profiles with a visible noise tradeoff."""
    people = []
    for index, noise in enumerate("22453"):
        habits = {}
        for key in QUESTIONS_BY_KEY:
            habits[key] = dict(own_answer=None, roommate_answer="no_preference", is_requirement=False)
        tidy = ["tidy", "very_tidy", "tidy", "relaxed", "moderately_tidy"][index]
        visits = ["less_than_weekly", "1_2", "less_than_weekly", "5_7", "never"][index]
        for key, own, want in [
            ("noise", noise, "22443"[index]),
            ("cleanliness", tidy, tidy),
            ("daytime_visitors", visits, visits),
            ("pets", "no_pets", "no_preference"),
            ("smoking", "smoker" if index == 4 else "non_smoker",
             "non_smoker" if index < 2 else "no_preference"),
        ]:
            habits[key] = dict(own_answer=own, roommate_answer=want,
                               is_requirement=key == "smoking" and index < 2)
        housing = dict(city="San Francisco, CA", neighborhood=None, budget_min=None,
                       budget_max=None, move_in_date=None, lease_months=None)
        housing.update(dict.fromkeys(HOUSING_FLAGS.values(), False))
        people.append(dict(lifestyle=habits, housing=housing))
    return people


def decode(data):
    """Allow only questionnaire fields and restore exact money and date types."""
    if not isinstance(data, list) or len(data) != len(NAMES):
        raise BadRequest("Five profiles are required.")
    people = []
    housing_keys = samples()[0]["housing"].keys()
    for person in data:
        if not isinstance(person, dict) or set(person) != {"housing", "lifestyle"}:
            raise BadRequest("Invalid profile.")
        answers = person["lifestyle"]
        if not isinstance(answers, dict) or answers.keys() != QUESTIONS_BY_KEY.keys():
            raise BadRequest("Incomplete questionnaire.")
        for key, row in answers.items():
            if not isinstance(row, dict):
                raise BadRequest("Invalid response.")
            lifestyle_answer(row, QUESTIONS_BY_KEY[key])
        if not isinstance(person["housing"], dict) or person["housing"].keys() != housing_keys:
            raise BadRequest("Invalid housing plan.")
        housing = housing_changes(person["housing"])
        validate_housing_state(dict(housing, city_is_requirement=False))
        people.append(dict(housing=housing, lifestyle=answers))
    return people


def candidates(people, viewer):
    """Use positive IDs because the evaluator reserves zero for its viewer."""
    return [dict(id=i + 1, name=NAMES[i], answers=p) for i, p in enumerate(people) if i != viewer]


def evaluate(people, viewer):
    """Keep eligibility, scores and tier grouping identical to the CLI."""
    return app_recommendations(people[viewer], candidates(people, viewer))


def matrix(people):
    """Expose actual P and A slices alongside per-pair production assessments."""
    matrices = build_matrices(dict(enumerate(people)))
    vectors = {}
    for group in matrices["groups"]:
        columns = group["columns"]
        vectors[group["field"]] = dict(values=group["values"],
                                       P=matrices["P"][:, columns].tolist(),
                                       A=matrices["A"][:, columns].tolist())
    return dict(vectors=vectors, rows=[evaluate(people, i)["candidates"] for i in range(len(people))])
