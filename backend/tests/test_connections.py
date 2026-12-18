"""Connection authorization, race safety and immutable directional history."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy.exc import IntegrityError

from app.extensions import db
from app.models import Connection, ConnectionEvent, ProfileSnapshot


def account(app, name):
    """Create a separate normal signed-in client with its own CSRF-bound cookie session."""
    client = app.test_client()
    client.environ_base["HTTP_X_CSRF_TOKEN"] = client.get("/api/auth/csrf").json["csrf_token"]
    credentials = {"email": f"{name}@example.test", "password": "testing-password"}
    response = client.post("/api/auth/register", json=credentials)
    assert response.status_code == 201
    uid = response.json["user"]["id"]
    assert client.post("/api/auth/login", json=credentials).status_code == 200
    client.environ_base["HTTP_X_CSRF_TOKEN"] = client.get("/api/auth/csrf").json["csrf_token"]
    assert client.patch("/api/profile", json={"full_name": name}).status_code == 200
    assert client.patch("/api/preferences/housing", json={"city": "San Francisco, CA", "lease_months": 12}).status_code == 200
    return client, uid


@pytest.fixture
def people(app):
    """Prepare three independent accounts for authorization and request tests."""
    return [account(app, name) for name in ("Ada", "Blake", "Casey")]


def test_send_lists_and_privacy(app, people):
    """A request is directional, private, CSRF-protected and exposes safe participant profiles."""
    (a, aid), (b, bid), (c, cid) = people
    assert a.get(f"/api/roommates/{bid}").status_code == 404
    response = a.post("/api/connections", json={"recipient_id": bid})
    assert response.status_code == 201
    connection = response.json["connection"]
    assert connection["status"] == "pending" and connection["sender_id"] == aid
    assert connection["relationship"]["direction"] == "outgoing"
    assert a.get("/api/connections").json["outgoing"][0]["id"] == connection["id"]
    assert b.get("/api/connections").json["incoming"][0]["id"] == connection["id"]
    assert c.get("/api/connections").json == {"incoming": [], "outgoing": [], "accepted": []}
    detail = a.get(f"/api/roommates/{bid}")
    assert detail.status_code == 200 and detail.json["compatibility"]["mutual_score"] == 100
    assert not {"email", "password_hash", "photo"} & detail.json["roommate"].keys()
    assert c.get(f"/api/roommates/{bid}").status_code == 404
    assert app.test_client().get("/api/connections").status_code == 401
    assert app.test_client().post("/api/connections", json={"recipient_id": bid}).status_code == 400


def test_self_duplicate_and_database_guard(app, people):
    """Both API validation and the unordered unique index prevent active duplicates."""
    (a, aid), (b, bid), _ = people
    assert a.post("/api/connections", json={"recipient_id": aid}).status_code == 400
    assert a.post("/api/connections", json={"recipient_id": True}).status_code == 400
    assert a.post("/api/connections", json={"recipient_id": 99999}).status_code == 404
    assert a.post("/api/connections", json={"recipient_id": bid}).status_code == 201
    assert a.post("/api/connections", json={"recipient_id": bid}).status_code == 409
    with app.app_context():
        db.session.add(Connection(sender_id=bid, recipient_id=aid, status="pending"))
        with pytest.raises(IntegrityError):
            db.session.commit()
        db.session.rollback()
        assert db.session.scalar(db.select(db.func.count()).select_from(Connection)) == 1
        db.session.add(Connection(sender_id=aid, recipient_id=aid, status="pending"))
        with pytest.raises(IntegrityError):
            db.session.commit()
        db.session.rollback()


@pytest.mark.parametrize("action,status", [("accept", "accepted"), ("decline", "declined"), ("withdraw", "withdrawn")])
def test_request_transitions_and_history(app, people, action, status):
    """Only the proper participant can transition a request; snapshots survive later edits."""
    (a, aid), (b, bid), (c, cid) = people
    connection = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    path = f"/api/connections/{connection['id']}/{action}"
    allowed, denied = (a, b) if action == "withdraw" else (b, a)
    assert c.post(path, json={}).status_code == 404
    assert denied.post(path, json={}).status_code == 403
    assert a.patch("/api/preferences/housing", json={"lease_months": 9}).status_code == 200
    response = allowed.post(path, json={})
    assert response.status_code == 200 and response.json["connection"]["status"] == status
    assert allowed.post(path, json={}).status_code == 409
    with app.app_context():
        events = db.session.execute(db.select(ConnectionEvent).order_by(ConnectionEvent.id)).scalars().all()
        assert [event.action for event in events] == ["requested", status]
        assert (events[0].actor_id, events[0].candidate_id) == (aid, bid)
        snapshot = db.session.get(ProfileSnapshot, events[0].actor_snapshot_id)
        assert snapshot.answers["housing"]["lease_months"] == 12
        current_id = events[1].actor_snapshot_id if action == "withdraw" else events[1].candidate_snapshot_id
        assert db.session.get(ProfileSnapshot, current_id).answers["housing"]["lease_months"] == 9
        assert db.session.scalar(db.select(db.func.count()).select_from(ProfileSnapshot)) == 3
    if action != "accept":
        new = a.post("/api/connections", json={"recipient_id": bid})
        assert new.status_code == 201 and new.json["connection"]["id"] != connection["id"]
        with app.app_context():
            assert db.session.get(Connection, connection["id"]).status == status
            assert db.session.scalar(db.select(db.func.count()).select_from(ConnectionEvent)) == 3
    else:
        assert len(a.get("/api/connections").json["accepted"]) == 1


def test_simultaneous_mutual_requests(app, people):
    """Two real concurrent transactions produce one accepted pair and both request events."""
    (a, aid), (b, bid), _ = people
    barrier = Barrier(2)

    def send(client, recipient):
        """Start each request from a distinct session at the same barrier."""
        barrier.wait(timeout=10)
        return client.post("/api/connections", json={"recipient_id": recipient})

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(send, a, bid)
        second = pool.submit(send, b, aid)
        responses = [first.result(timeout=15), second.result(timeout=15)]
    assert sorted(response.status_code for response in responses) == [200, 201]
    with app.app_context():
        connection = db.session.execute(db.select(Connection)).scalar_one()
        assert connection.status == "accepted"
        events = db.session.execute(db.select(ConnectionEvent).order_by(ConnectionEvent.id)).scalars().all()
        assert [event.action for event in events] == ["requested", "requested", "accepted"]
        assert {event.actor_id for event in events[:2]} == {aid, bid}
        assert events[-1].automatic
        assert db.session.scalar(db.select(db.func.count()).select_from(ProfileSnapshot)) == 2


def test_recommendation_relationship_status(app, authenticated_client):
    """Recommendation rows expose pending direction and mutual connection state in one batch."""
    assert app.test_cli_runner().invoke(args=["seed-recommendation-fixtures"]).exit_code == 0
    client = authenticated_client
    assert client.patch("/api/preferences/housing", json={"city": "San Francisco, CA", "lease_months": 12}).status_code == 200
    initial = client.get("/api/recommendations").json["recommendations"]
    uid = initial[0]["roommate"]["id"]
    assert initial[0]["relationship"]["status"] == "unconnected"
    request = client.post("/api/connections", json={"recipient_id": uid}).json["connection"]
    after = client.get("/api/recommendations").json["recommendations"]
    assert next(row for row in after if row["roommate"]["id"] == uid)["relationship"] == {
        "status": "pending", "direction": "outgoing", "connection_id": request["id"], "conversation_id": None}


def test_registered_discovery_to_chat(app, people):
    """Discover mutually eligible people and keep an accepted chat after a city change."""
    from app.models import User
    from app.preferences.questions import QUESTIONS

    (a, aid), (b, bid), (unfinished, _) = people
    for client in (a, b, unfinished):
        assert client.patch("/api/preferences/housing", json={
            "budget_min": "1200", "budget_max": "1500", "move_in_date": "2027-06-01"
        }).status_code == 200
        for question in QUESTIONS:
            if question["required_for_onboarding"]:
                assert client.put("/api/preferences/lifestyle/" + question["question_key"], json={
                    "own_answer": question["own_answers"][0], "roommate_answer": "no_preference",
                    "is_requirement": False}).status_code == 200
    for client in (a, b):
        assert client.post("/api/onboarding/complete").status_code == 200
    with app.app_context():
        db.session.get(User, bid).photo = b"portrait"
        db.session.commit()

    profile = f"/api/roommates/{bid}"
    assert unfinished.get(profile).status_code == 404
    assert unfinished.get(profile + "/photo").status_code == 404
    assert a.get(f"/api/roommates/{aid}").status_code == 404
    for client, other in ((a, bid), (b, aid)):
        result, = client.get("/api/recommendations").json["recommendations"]
        assert result["roommate"]["id"] == other
        assert not result["roommate"]["is_demo"]
        assert client.get("/api/roommates").json["roommates"] == [result["roommate"]]
        assert client.get(f"/api/roommates/{other}").json["roommate"] == result["roommate"]
    assert a.get(profile + "/photo").data == b"portrait"

    assert b.put("/api/preferences/lifestyle/pets", json={
        "own_answer": "no_pets", "roommate_answer": "no_pets", "is_requirement": True
    }).status_code == 200
    for client in (a, b):
        row, = client.get("/api/recommendations").json["recommendations"]
        direction = "candidate_to_viewer" if client is a else "viewer_to_candidate"
        assert not row[direction]["requirements_passed"]
        assert client.get("/api/roommates").json["roommates"] == [row["roommate"]]
        detail = client.get(f"/api/roommates/{row['roommate']['id']}").json
        assert detail["compatibility"][direction] == row[direction]
    assert a.get(profile + "/photo").data == b"portrait"
    assert b.patch("/api/preferences/housing", json={"city": "Seattle"}).status_code == 200
    assert a.put("/api/preferences/lifestyle/pets", json={
        "own_answer": "no_pets", "roommate_answer": "no_preference", "is_requirement": False
    }).status_code == 200
    assert a.get(profile).status_code == 404
    assert b.patch("/api/preferences/housing", json={"city": "San Francisco, CA"}).status_code == 200
    assert a.get(profile).status_code == 200
    request = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    accepted = b.post(f"/api/connections/{request['id']}/accept", json={}).json["connection"]
    assert b.patch("/api/preferences/housing", json={"city": "Seattle"}).status_code == 200
    assert a.get(profile).status_code == 200
    messages = f"/api/conversations/{accepted['relationship']['conversation_id']}/messages"
    assert a.post(messages, json={"content": "Hello!"}).status_code == 201
    assert b.get(messages).json["messages"][0]["content"] == "Hello!"


def test_activity_reads_are_private_and_do_not_change_history(people):
    """Reading a preview never accepts a request or sends a chat read receipt."""
    (a, _), (b, bid), (c, _) = people
    feed = "/api/connections?activity=1"
    read = "/api/connections/read"
    row = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    cid = row["id"]
    assert not row["notification_unread"]
    assert b.post(read, json={"incoming": [True]}).status_code == 400
    c.post(read, json={"incoming": [cid]})
    assert b.get(feed).json["incoming"][0]["notification_unread"]
    assert b.post(read, json={"incoming": [cid]}).status_code == 200
    pending = b.get(feed).json["incoming"][0]
    assert not pending["notification_unread"] and pending["updated_at"] == row["updated_at"]
    accepted = b.post(f"/api/connections/{cid}/accept", json={}).json["connection"]
    assert not accepted["notification_unread"]
    assert a.get(feed).json["accepted"][0]["notification_unread"]
    thread = accepted["relationship"]["conversation_id"]
    path = f"/api/conversations/{thread}/messages"
    for content in ("First", "Latest"):
        b.post(path, json={"content": content})
    a.post(path, json={"content": "Outgoing"})
    preview, = a.get(feed).json["messages"]
    assert preview["content"] == "Latest"
    assert c.get(feed).json["messages"] == []
    markers = {"accepted": [cid], "messages": [preview["id"]]}
    c.post(read, json=markers)
    assert a.get(feed).json["messages"][0]["notification_unread"]
    assert a.post(read, json=markers).status_code == 200
    result = a.get(feed).json
    assert not result["accepted"][0]["notification_unread"]
    assert not result["messages"][0]["notification_unread"]
    assert a.get("/api/conversations/unread-count").json["unread_count"] == 2
    b.post(path, json={"content": "New"})
    a.post(read, json=markers)
    assert a.get(feed).json["messages"][0]["notification_unread"]
