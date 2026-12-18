from sqlalchemy import event

from app.extensions import db
from app.models import HousingPreference, LifestylePreference, User

PATH = "/api/recommendations"


def add_candidate(key, neighborhood="Astoria", city="New York", **housing):
    """Persist a visible test candidate with real questionnaire relationships."""
    user = User(email=f"{key or 'private'}@example.com", password_hash="not-a-login", demo_key=key,
                full_name=(key or "Private").title())
    user.housing_preference = HousingPreference(city=city, neighborhood=neighborhood, **housing)
    db.session.add(user)
    db.session.flush()
    return user


def test_saved_answers_rank_visible_candidates(app, authenticated_client):
    """The API uses stored answers, normalized cities, descending scores and stable ties."""
    assert app.test_client().get(PATH).status_code == 401
    assert authenticated_client.get(PATH).json == {"recommendations": []}
    assert authenticated_client.patch("/api/preferences/housing", json={
        "city": "  NEW   YORK ", "neighborhood": "Astoria"}).status_code == 200
    with app.app_context():
        zero = add_candidate("maya", neighborhood="Greenpoint")
        first = add_candidate("jordan")
        second = add_candidate("priya")
        add_candidate("elena", city="Queens")
        add_candidate(None)
        ids = [first.id, second.id, zero.id]
        db.session.commit()
        queries = []

        def record_query(connection, cursor, statement, parameters, context, executemany):
            """Count executed statements to detect queries inside the candidate loop."""
            queries.append(statement)

        event.listen(db.engine, "before_cursor_execute", record_query)
        try:
            response = authenticated_client.get(PATH)
        finally:
            event.remove(db.engine, "before_cursor_execute", record_query)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    results = response.json["recommendations"]
    assert [item["roommate"]["id"] for item in results] == ids
    assert [item["mutual_score"] for item in results] == [100, 100, 0]
    assert len(queries) <= 6  # Identity, profiles and batched relationships/conversations.
    for item in results:
        assert not {"email", "password_hash", "photo"} & item["roommate"].keys()
        assert item["viewer_to_candidate"]["assessed_flexible_count"] == 1
        assert item["candidate_to_viewer"]["assessed_flexible_count"] == 1
        assert item["roommate"] == authenticated_client.get(
            f"/api/roommates/{item['roommate']['id']}").json["roommate"]


def test_candidate_requirement_ranks_after_zero_fit(app, authenticated_client):
    """A reverse conflict with perfect flexible fit ranks below a passing zero."""
    assert authenticated_client.patch("/api/preferences/housing", json={
        "city": "New York", "neighborhood": "Astoria"}).status_code == 200
    assert authenticated_client.put("/api/preferences/lifestyle/pets", json={
        "own_answer": "has_pets", "roommate_answer": "no_pets", "is_requirement": True}).status_code == 200
    with app.app_context():
        candidate = add_candidate("maya")
        candidate.lifestyle_preferences = [LifestylePreference(
            question_key="pets", own_answer="no_pets", roommate_answer="no_pets", is_requirement=True)]
        db.session.commit()
    conflict, = authenticated_client.get(PATH).json["recommendations"]
    assert not conflict["candidate_to_viewer"]["requirements_passed"]
    assert conflict["mutual_score"] == 100
    with app.app_context():
        other = add_candidate("priya", neighborhood="Greenpoint")
        other.lifestyle_preferences = [LifestylePreference(
            question_key="pets", own_answer="no_pets", roommate_answer="no_preference", is_requirement=False)]
        db.session.commit()
    rows = authenticated_client.get(PATH).json["recommendations"]
    assert [row["mutual_score"] for row in rows] == [0, 100]
    # Both directions pass after the viewer changes the actual saved personal answer.
    assert authenticated_client.put("/api/preferences/lifestyle/pets", json={
        "own_answer": "no_pets", "roommate_answer": "no_pets", "is_requirement": True}).status_code == 200
    result = authenticated_client.get(PATH).json["recommendations"]
    assert [row["mutual_score"] for row in result] == [100, 0]
    assert authenticated_client.put("/api/preferences/lifestyle/pets", json={
        "own_answer": None, "roommate_answer": "no_pets", "is_requirement": True}).status_code == 200
    remaining, = authenticated_client.get(PATH).json["recommendations"]
    assert remaining["roommate"]["full_name"] == "Priya"
