"""Private messaging, keyset pagination, read cursors and conversation lifecycle."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from flask_migrate import downgrade, upgrade
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.extensions import db
from app.models import Connection, ConnectionEvent, Conversation, Message
from conftest import MIGRATIONS
from test_connections import account, people


def accept_pair(people):
    """Connect the first two normal accounts through the public authenticated API."""
    (a, aid), (b, bid), _ = people
    request = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    accepted = b.post(f"/api/connections/{request['id']}/accept", json={})
    assert accepted.status_code == 200
    return accepted.json["connection"]["relationship"]["conversation_id"]


def test_exactly_one_conversation_and_pending_access(app, people):
    """Acceptance creates one shared thread; pending requests do not create or expose one."""
    (a, aid), (b, bid), _ = people
    request = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    assert request["relationship"]["conversation_id"] is None
    assert a.get("/api/conversations").json == {"conversations": []}
    accepted = b.post(f"/api/connections/{request['id']}/accept", json={}).json["connection"]
    cid = accepted["relationship"]["conversation_id"]
    assert cid is not None
    assert b.post(f"/api/connections/{request['id']}/accept", json={}).status_code == 409
    assert a.post("/api/connections", json={"recipient_id": bid}).status_code == 409
    for client in (a, b):
        rows = client.get("/api/conversations").json["conversations"]
        assert len(rows) == 1 and rows[0]["id"] == cid
        assert rows[0]["latest_message"] is None and rows[0]["unread_count"] == 0
    with app.app_context():
        db.session.add(Conversation(connection_id=request["id"]))
        with pytest.raises(IntegrityError):
            db.session.commit()
        db.session.rollback()
        assert db.session.scalar(db.select(db.func.count()).select_from(Conversation)) == 1


def test_simultaneous_accept_and_reciprocal_request(app, people):
    """Racing recipient actions cannot create two conversations or duplicate accept events."""
    (a, aid), (b, bid), _ = people
    connection = a.post("/api/connections", json={"recipient_id": bid}).json["connection"]
    other_session = app.test_client()
    with b.session_transaction() as session:
        state = dict(session)
    with other_session.session_transaction() as session:
        session.update(state)
    other_session.environ_base["HTTP_X_CSRF_TOKEN"] = state["csrf_token"]
    barrier = Barrier(2)

    def action(client, path, data):
        """Issue one recipient action concurrently from a separate cookie session."""
        barrier.wait(timeout=10)
        return client.post(path, json=data).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(action, b, f"/api/connections/{connection['id']}/accept", {})
        second = pool.submit(action, other_session, "/api/connections", {"recipient_id": aid})
        statuses = [first.result(timeout=15), second.result(timeout=15)]
    assert sorted(statuses) == [200, 409]
    with app.app_context():
        assert db.session.scalar(db.select(db.func.count()).select_from(Conversation)) == 1
        assert db.session.scalar(db.select(db.func.count()).select_from(ConnectionEvent).where(ConnectionEvent.action == "accepted")) == 1


def test_send_read_and_unread_cursor(app, people):
    """Only displayed incoming messages become read and repeated receipts preserve timestamps."""
    (a, aid), (b, bid), _ = people
    cid = accept_pair(people)
    path = f"/api/conversations/{cid}/messages"
    first = a.post(path, json={"content": "Hello! 👋"})
    assert first.status_code == 201 and first.json["message"]["sender_id"] == aid
    mid = first.json["message"]["id"]
    second = a.post(path, json={"content": "Are you free tomorrow?"}).json["message"]
    own = b.post(path, json={"content": "I am!"}).json["message"]
    assert b.get("/api/conversations/unread-count").json["unread_count"] == 2
    assert a.get("/api/conversations/unread-count").json["unread_count"] == 1
    summary = b.get("/api/conversations").json["conversations"][0]
    assert summary["latest_message"]["id"] == own["id"] and summary["unread_count"] == 2
    response = b.post(f"/api/conversations/{cid}/read", json={"through_id": mid})
    assert response.json["marked_read"] == 1
    assert b.get("/api/conversations/unread-count").json["unread_count"] == 1
    messages = b.get(path).json["messages"]
    assert [row["id"] for row in messages] == [mid, second["id"], own["id"]]
    timestamp = messages[0]["read_at"]
    assert timestamp is not None and messages[1]["read_at"] is None
    assert b.post(f"/api/conversations/{cid}/read", json={"through_id": own["id"]}).json["marked_read"] == 1
    assert b.post(f"/api/conversations/{cid}/read", json={"through_id": own["id"]}).json["marked_read"] == 0
    messages = b.get(path).json["messages"]
    assert messages[0]["read_at"] == timestamp and messages[-1]["read_at"] is None
    assert b.get("/api/conversations/unread-count").json["unread_count"] == 0
    with app.app_context():
        events = db.session.execute(db.select(ConnectionEvent)).scalars().all()
        assert [row.action for row in events] == ["requested", "accepted"]


def test_message_pagination_and_validation(app, people):
    """History pages and forward polling use stable cursors without omissions or duplicates."""
    (a, aid), (b, bid), _ = people
    cid = accept_pair(people)
    path = f"/api/conversations/{cid}/messages"
    ids = [a.post(path, json={"content": f"Message {i}"}).json["message"]["id"] for i in range(5)]
    newest = b.get(path + "?limit=2").json
    assert [row["id"] for row in newest["messages"]] == ids[-2:]
    assert newest["has_more"] and newest["next_before_id"] == ids[-2]
    older = b.get(path + f"?limit=2&before_id={newest['next_before_id']}").json
    assert [row["id"] for row in older["messages"]] == ids[1:3]
    forward = b.get(path + f"?limit=2&after_id={ids[0]}").json
    assert [row["id"] for row in forward["messages"]] == ids[1:3] and forward["has_more"]
    final = b.get(path + f"?after_id={forward['next_after_id']}").json
    assert [row["id"] for row in final["messages"]] == ids[3:] and not final["has_more"]
    for query in ("limit=0", "limit=101", "before_id=-1", "after_id=abc", "before_id=1&after_id=2", "limit=1&limit=2"):
        assert a.get(path + "?" + query).status_code == 400
    for body in ({}, {"content": "  \n "}, {"content": "x" * 5001}, {"content": 5}, {"content": "hi", "sender_id": bid}):
        assert a.post(path, json=body).status_code == 400


def test_unauthorized_and_inactive_conversation(app, people):
    """Third parties and participants without accepted connections cannot read, send or mark messages."""
    (a, aid), (b, bid), (c, cid_user) = people
    cid = accept_pair(people)
    path = f"/api/conversations/{cid}/messages"
    mid = a.post(path, json={"content": "Private"}).json["message"]["id"]
    assert c.get("/api/conversations").json == {"conversations": []}
    assert c.get("/api/conversations/unread-count").json["unread_count"] == 0
    assert c.get(path).status_code == 404
    assert c.post(path, json={"content": "Intrusion"}).status_code == 404
    assert c.post(f"/api/conversations/{cid}/read", json={"through_id": mid}).status_code == 404
    assert b.post(f"/api/conversations/{cid}/read", json={"through_id": 999999}).status_code == 400
    assert app.test_client().get(path).status_code == 401
    with app.app_context():
        connection = db.session.get(Conversation, cid).connection
        connection.status = "declined"
        db.session.commit()
    assert a.get(path).status_code == 404
    assert a.post(path, json={"content": "No longer allowed"}).status_code == 404


def test_migration_backfills_accepted_connections(app, people):
    """Upgrading from the connections branch creates one thread for every accepted pair."""
    (a, aid), (b, bid), _ = people
    with app.app_context():
        downgrade(directory=MIGRATIONS, revision="e5b31ca72a10")
        db.session.execute(text("INSERT INTO connections (sender_id, recipient_id, status) VALUES (:a, :b, 'accepted')"), {"a": aid, "b": bid})
        db.session.commit()
        upgrade(directory=MIGRATIONS)
        upgrade(directory=MIGRATIONS)
        row = db.session.execute(db.select(Conversation)).scalar_one()
        assert row.connection.status == "accepted"
