import pytest

from app.extensions import db
from app.models import User
from app.onboarding.state import onboarding_state
from app.recommendation_fixtures import FIXTURES, FIXTURE_KEYS

COMMAND = ["seed-recommendation-fixtures"]
PERSONAL = {"cleanliness": "tidy", "noise": "2", "sleep_schedule": "early", "pets": "no_pets",
            "roommate_dynamic": "friendly", "smoking": "non_smoker", "daytime_visitors": "1_2",
            "overnight_guests": "never"}


@pytest.fixture
def viewer(app, authenticated_client):
    """Seed candidates and save the requested viewer baseline through real API routes."""
    result = app.test_cli_runner().invoke(args=COMMAND)
    assert result.exit_code == 0, result.output
    client = authenticated_client
    assert client.patch("/api/profile", json={"full_name": "Temporary test viewer"}).status_code == 200
    assert client.patch("/api/preferences/housing", json={
        "city": "San Francisco, CA", "neighborhood": "Mission District",
        "budget_min": "1200", "budget_max": "1500", "move_in_date": "2027-06-01",
        "lease_months": 12}).status_code == 200
    for key, own in PERSONAL.items():
        assert client.put(f"/api/preferences/lifestyle/{key}", json={
            "own_answer": own, "roommate_answer": {"noise": "2", "overnight_guests": "1_2"}.get(key, "no_preference"),
            "is_requirement": False}).status_code == 200
    assert client.post("/api/onboarding/complete").status_code == 200
    return client


def recommendations(client):
    """Read actual matcher results keyed by the recognizable fixture name."""
    response = client.get("/api/recommendations")
    assert response.status_code == 200
    rows = response.json["recommendations"]
    tiers = [(not (row["viewer_to_candidate"]["requirements_passed"]
                   and row["candidate_to_viewer"]["requirements_passed"]),
              -row["mutual_score"], row["roommate"]["id"]) for row in rows]
    assert tiers == sorted(tiers)
    return {row["roommate"]["full_name"]: row for row in rows}


def field_score(result, field):
    """Find the viewer's field score in the backend explanation."""
    return next(row["score"] for row in result["viewer_to_candidate"]["fields"] if row["field"] == field)


def test_baseline_scores_and_drew_fields(viewer):
    """All six are eligible with the requested baseline and exact directional scoring."""
    results = recommendations(viewer)
    expected = {"Avery": 100, "Blake": 2200 / 23, "Casey": 9900 / 109,
                "Drew": 5950 / 69, "Ellis": 100, "Frankie": 15200 / 191}
    assert set(results) == set(expected)
    for name, score in expected.items():
        assert results[name]["mutual_score"] == pytest.approx(score)
        assert results[name]["viewer_to_candidate"]["assessed_flexible_count"] == 6
        assert results[name]["candidate_to_viewer"]["assessed_flexible_count"] == 5
        assert results[name]["roommate"]["photo_url"] == f"/images/sf_{name.lower()}.jpg"
    assert field_score(results["Drew"], "move_in_date") == 0.5
    assert field_score(results["Drew"], "lease_months") == 0.75
    assert field_score(results["Frankie"], "overnight_guests") == 0.75


def test_viewer_preference_noise_reverses_order(viewer):
    """Changing only the requested noise level swaps Avery and Blake's ranking."""
    before = recommendations(viewer)
    assert before["Avery"]["mutual_score"] > before["Blake"]["mutual_score"]
    assert viewer.put("/api/preferences/lifestyle/noise", json={
        "own_answer": "2", "roommate_answer": "4", "is_requirement": False}).status_code == 200
    after = recommendations(viewer)
    assert after["Blake"]["mutual_score"] > after["Avery"]["mutual_score"]
    assert after["Blake"]["mutual_score"] == before["Avery"]["mutual_score"]
    assert after["Avery"]["mutual_score"] == before["Blake"]["mutual_score"]


def test_viewer_personal_noise_only_changes_reverse_fit(viewer):
    """The viewer's habit changes reverse fit without altering their requested fit."""
    before = recommendations(viewer)
    assert viewer.put("/api/preferences/lifestyle/noise", json={
        "own_answer": "4", "roommate_answer": "2", "is_requirement": False}).status_code == 200
    after = recommendations(viewer)
    for name in ("Avery", "Blake"):
        assert before[name]["candidate_to_viewer"]["score"] == 1
        assert after[name]["candidate_to_viewer"]["score"] == 0.9
        assert after[name]["viewer_to_candidate"] == before[name]["viewer_to_candidate"]
        assert after[name]["roommate"] == before[name]["roommate"]


def test_budget_requirement_ranks_last_casey(viewer):
    """The budget-specific flag demotes Casey's gap without applying to other housing fields."""
    before = recommendations(viewer)
    assert field_score(before["Casey"], "budget") == 0.5
    assert viewer.patch("/api/preferences/housing", json={"budget_is_requirement": True}).status_code == 200
    after = recommendations(viewer)
    assert set(after) == set(before)
    assert list(after)[-1] == "Casey"
    assert not after["Casey"]["viewer_to_candidate"]["requirements_passed"]


def test_reverse_pet_requirement_ranks_last_ellis(viewer):
    """Ellis ranks last for a viewer with pets despite the viewer having no pet preference."""
    before = recommendations(viewer)
    assert viewer.put("/api/preferences/lifestyle/pets", json={
        "own_answer": "has_pets", "roommate_answer": "no_preference", "is_requirement": False}).status_code == 200
    after = recommendations(viewer)
    assert set(after) == set(before)
    assert list(after)[-1] == "Ellis"
    assert not after["Ellis"]["candidate_to_viewer"]["requirements_passed"]


def test_overnight_requirement_ranks_last_frankie(viewer):
    """The same overnight ceiling is scored when flexible and ranks conflicts last when required."""
    before = recommendations(viewer)
    assert viewer.put("/api/preferences/lifestyle/overnight_guests", json={
        "own_answer": "never", "roommate_answer": "1_2", "is_requirement": True}).status_code == 200
    after = recommendations(viewer)
    assert set(after) == set(before)
    assert list(after)[-1] == "Frankie"
    assert not after["Frankie"]["viewer_to_candidate"]["requirements_passed"]


def test_seed_updates_only_owned_fixtures(app, viewer):
    """Reruns repair fixture edits, retain IDs, and leave the signed-in account unchanged."""
    own_profile = viewer.get("/api/profile").json
    own_housing = viewer.get("/api/preferences/housing").json
    own_lifestyle = viewer.get("/api/preferences/lifestyle").json
    with app.app_context():
        users = db.session.execute(db.select(User).where(User.demo_key.in_(FIXTURE_KEYS))).scalars().all()
        ids = {user.demo_key: user.id for user in users}
        for user in users:
            assert onboarding_state(user)["completed"]
        avery = next(user for user in users if user.demo_key == "sf_avery")
        avery.housing_preference.budget_min = 100
        avery.housing_preference.budget_is_requirement = True
        avery.bio = "Edited fixture"
        next(row for row in avery.lifestyle_preferences if row.question_key == "noise").own_answer = "5"
        db.session.commit()
    result = app.test_cli_runner().invoke(args=COMMAND)
    assert result.exit_code == 0, result.output
    with app.app_context():
        users = db.session.execute(db.select(User).where(User.demo_key.in_(FIXTURE_KEYS))).scalars().all()
        assert len(users) == 6
        assert {user.demo_key: user.id for user in users} == ids
        for user in users:
            assert onboarding_state(user)["completed"]
    assert recommendations(viewer)["Avery"]["mutual_score"] == 100
    assert viewer.get("/api/profile").json == own_profile
    assert viewer.get("/api/preferences/housing").json == own_housing
    assert viewer.get("/api/preferences/lifestyle").json == own_lifestyle


@pytest.mark.parametrize("collision", ["email", "key"])
def test_identity_collision_rolls_back_all_fixtures(app, collision):
    """A collision on the final identity cannot claim an account or partially seed others."""
    fixture = FIXTURES[-1]
    with app.app_context():
        existing = User(email=fixture["email"] if collision == "email" else "unrelated@example.test",
                        demo_key=fixture["key"] if collision == "key" else None,
                        password_hash="untouched", full_name="Unrelated account")
        db.session.add(existing)
        db.session.commit()
        existing_id = existing.id
    result = app.test_cli_runner().invoke(args=COMMAND)
    assert result.exit_code != 0
    assert "Identity collision" in result.output and "No changes were saved" in result.output
    with app.app_context():
        users = db.session.execute(db.select(User)).scalars().all()
        assert len(users) == 1
        assert users[0].id == existing_id and users[0].full_name == "Unrelated account"


def test_fixtures_cannot_log_in(app, viewer):
    """Even a known fixture password cannot turn fictional candidates into login accounts."""
    from werkzeug.security import generate_password_hash

    with app.app_context():
        user = db.session.execute(db.select(User).filter_by(demo_key="sf_avery")).scalar_one()
        user.password_hash = generate_password_hash("known-password")
        db.session.commit()
    response = viewer.post("/api/auth/login", json={"email": FIXTURES[0]["email"], "password": "known-password"})
    assert response.status_code == 401
