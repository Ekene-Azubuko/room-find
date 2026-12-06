"""Six explicit local fixtures for exercising directional roommate recommendations."""
import secrets
from datetime import date
from decimal import Decimal

import click
from flask.cli import with_appcontext
from sqlalchemy.exc import SQLAlchemyError
from werkzeug.security import generate_password_hash

from .extensions import db
from .models import HousingPreference, LifestylePreference, User, utc_now
from .onboarding.state import onboarding_state
from .preferences.questions import QUESTIONS
from .preferences.validation import FLAG_FIELDS

FIXTURES = [
    {"key": "sf_avery", "name": "Avery", "email": "avery@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Avery enjoys neighborhood walks and cooking shared dinners; this is the baseline profile."},
    {"key": "sf_blake", "name": "Blake", "email": "blake@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Blake enjoys a lively home but prefers a quieter roommate. Compare the two noise directions."},
    {"key": "sf_casey", "name": "Casey", "email": "casey@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Casey likes reading in local cafes and is looking for a slightly higher rent range."},
    {"key": "sf_drew", "name": "Drew", "email": "drew@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Drew is moving in mid-June for a nine-month stay and enjoys weekend hikes."},
    {"key": "sf_ellis", "name": "Ellis", "email": "ellis@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Ellis enjoys baking and needs a home without roommate pets. That preference is a must-have."},
    {"key": "sf_frankie", "name": "Frankie", "email": "frankie@room-find-fixtures.invalid",
     "bio": "Fictional test roommate. Frankie prefers Sunset, enjoys beach walks, and hosts overnight guests three to four nights weekly."},
]
FIXTURE_KEYS = tuple(fixture["key"] for fixture in FIXTURES)
PERSONAL_BASELINE = {
    "cleanliness": "tidy", "noise": "2", "sleep_schedule": "early", "pets": "no_pets",
    "roommate_dynamic": "friendly", "smoking": "non_smoker",
    "daytime_visitors": "1_2", "overnight_guests": "never",
}


def update_fixture(fixture):
    """Create or reset one explicitly identified fixture, refusing ownership collisions."""
    key, email = fixture["key"], fixture["email"]
    existing = db.session.execute(db.select(User).where(
        (User.demo_key == key) | (User.email == email)).with_for_update()).scalars().all()
    if existing and (len(existing) != 1 or existing[0].demo_key != key or existing[0].email != email):
        raise ValueError(f"Identity collision for {fixture['name']}; refusing to overwrite another account.")
    if existing:
        user = existing[0]
    else:
        user = User(demo_key=key, email=email,
                    password_hash=generate_password_hash(secrets.token_urlsafe(48)))
        db.session.add(user)
    user.full_name = fixture["name"]
    user.bio = fixture["bio"]
    user.age = 26
    user.occupation = "Fictional development profile"
    user.life_stage = "Working professional"
    if user.housing_preference is None:
        user.housing_preference = HousingPreference()
    housing = user.housing_preference
    housing.city = "San Francisco, CA"
    housing.neighborhood = "Sunset" if key == "sf_frankie" else "Mission District"
    housing.budget_min = Decimal("1600.00") if key == "sf_casey" else Decimal("1400.00")
    housing.budget_max = Decimal("1800.00") if key == "sf_casey" else Decimal("1650.00")
    housing.move_in_date = date(2027, 6, 15) if key == "sf_drew" else date(2027, 6, 1)
    housing.lease_months = 9 if key == "sf_drew" else 12
    for flag in FLAG_FIELDS:
        setattr(housing, flag, False)
    saved = {row.question_key: row for row in user.lifestyle_preferences}
    for question in QUESTIONS:
        topic = question["question_key"]
        row = saved.get(topic)
        if row is None:
            row = LifestylePreference(question_key=topic)
            user.lifestyle_preferences.append(row)
        # The older general-guests topic has no supplied personal answer; keep it unknown.
        row.own_answer = PERSONAL_BASELINE.get(topic)
        row.roommate_answer = "2" if topic == "noise" else "no_preference"
        row.is_requirement = False
        if key == "sf_blake" and topic == "noise":
            row.own_answer = "4"
        if key == "sf_ellis" and topic == "pets":
            row.roommate_answer = "no_pets"
            row.is_requirement = True
        if key == "sf_frankie" and topic == "overnight_guests":
            row.own_answer = "3_4"
    db.session.flush()
    if not onboarding_state(user)["eligible"]:
        raise ValueError(f"Incomplete or invalid questionnaire for {fixture['name']}.")
    user.onboarding_completed_at = user.onboarding_completed_at or utc_now()


@click.command("seed-recommendation-fixtures")
@with_appcontext
def seed_recommendation_fixtures():
    """Upsert only the six fictional recommendation fixtures in one transaction."""
    try:
        for fixture in FIXTURES:
            update_fixture(fixture)
        db.session.commit()
    except ValueError as error:
        db.session.rollback()
        raise click.ClickException(f"{error} No changes were saved.") from error
    except SQLAlchemyError as error:
        db.session.rollback()
        raise click.ClickException("Could not seed recommendation fixtures; no changes were saved. Check migrations and identity collisions.") from error
    click.echo("Updated 6 recommendation fixtures in San Francisco, CA; other users were preserved.")
