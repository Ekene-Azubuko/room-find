"""Transactional connection state transitions and immutable behavioral snapshots."""
from datetime import date
from decimal import Decimal
import hashlib
import json

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload
from werkzeug.exceptions import BadRequest, Conflict, Forbidden, NotFound

from .extensions import db
from .models import Connection, ConnectionEvent, Conversation, ProfileSnapshot, User


def active_connections(user_id):
    """Select pending or accepted relationships belonging to one account."""
    return db.select(Connection).options(selectinload(Connection.conversation)).where(
        (Connection.sender_id == user_id) | (Connection.recipient_id == user_id),
        Connection.status.in_(["pending", "accepted"]))


def relationship(connection, viewer_id):
    """Expose the viewer's connection state without historical or private account data."""
    if connection is None:
        return {"status": "unconnected", "direction": None, "connection_id": None, "conversation_id": None}
    return {"status": "connected" if connection.status == "accepted" else "pending",
            "direction": "outgoing" if connection.sender_id == viewer_id else "incoming",
            "connection_id": connection.id,
            "conversation_id": connection.conversation.id if connection.conversation else None}


def lock_pair(first_id, second_id):
    """Serialize even absent connection rows by locking both users in ascending ID order."""
    if first_id == second_id:
        raise BadRequest("You cannot connect with yourself.")
    users = db.session.execute(db.select(User).where(User.id.in_([first_id, second_id]))
        .order_by(User.id).with_for_update().execution_options(populate_existing=True)
        .options(selectinload(User.housing_preference), selectinload(User.lifestyle_preferences))).scalars().all()
    if len(users) != 2:
        raise NotFound("Roommate not found.")
    return {user.id: user for user in users}


def snapshot_value(value):
    """Keep exact monetary amounts and dates in the stored questionnaire JSON."""
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"Unsupported questionnaire value: {type(value).__name__}")


def snapshot_profile(user):
    """Reuse an immutable version of the server-current matching answers under a user lock."""
    # Import at call time because routes also use these state-transition helpers.
    from .routes import matching_answers

    encoded = json.dumps(matching_answers(user), default=snapshot_value, sort_keys=True)
    digest = hashlib.sha256(encoded.encode()).hexdigest()
    existing = db.session.execute(db.select(ProfileSnapshot).filter_by(user_id=user.id, digest=digest)).scalar_one_or_none()
    if existing is not None:
        return existing.id
    snapshot = ProfileSnapshot(user_id=user.id, digest=digest, answers=json.loads(encoded))
    db.session.add(snapshot)
    db.session.flush()
    return snapshot.id


def record_action(connection, users, actor_id, action, automatic=False):
    """Append an actor-to-candidate event with both matching profiles at action time."""
    candidate_id = connection.recipient_id if connection.sender_id == actor_id else connection.sender_id
    db.session.add(ConnectionEvent(connection_id=connection.id, actor_id=actor_id, candidate_id=candidate_id,
        action=action, automatic=automatic, actor_snapshot_id=snapshot_profile(users[actor_id]),
        candidate_snapshot_id=snapshot_profile(users[candidate_id])))


def save_connection():
    """Commit state and history atomically, reporting database conflicts without partial events."""
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise Conflict("This connection changed. Refresh and try again.") from None


def send_request(actor_id, recipient_id):
    """Create a request or accept an existing request sent in the opposite direction."""
    users = lock_pair(actor_id, recipient_id)
    existing = db.session.execute(active_connections(actor_id).where(
        (Connection.sender_id == recipient_id) | (Connection.recipient_id == recipient_id))).scalar_one_or_none()
    if existing is not None:
        if existing.status == "accepted" or existing.sender_id == actor_id:
            raise Conflict("An active connection or outgoing request already exists.")
        record_action(existing, users, actor_id, "requested")
        accept_connection(existing)
        record_action(existing, users, actor_id, "accepted", automatic=True)
        save_connection()
        return existing, False
    connection = Connection(sender_id=actor_id, recipient_id=recipient_id, status="pending")
    db.session.add(connection)
    db.session.flush()
    record_action(connection, users, actor_id, "requested")
    save_connection()
    return connection, True


def change_request(connection_id, actor_id, action):
    """Authorize and record one pending request transition under the same pair locks."""
    connection = db.session.get(Connection, connection_id)
    if connection is None or actor_id not in (connection.sender_id, connection.recipient_id):
        raise NotFound("Connection not found.")
    users = lock_pair(connection.sender_id, connection.recipient_id)
    db.session.refresh(connection, with_for_update=True)
    authorized = connection.sender_id if action == "withdrawn" else connection.recipient_id
    if actor_id != authorized:
        raise Forbidden("Only the request's sender can withdraw, and only its recipient can accept or decline.")
    if connection.status != "pending":
        raise Conflict("Only pending requests can be changed.")
    if action == "accepted":
        accept_connection(connection)
    else:
        connection.status = action
    record_action(connection, users, actor_id, action)
    save_connection()
    return connection


def accept_connection(connection):
    """Create the unique thread atomically with acceptance under the existing pair locks."""
    # Acceptance creates a fresh notification for the original sender.
    connection.notification_read_at = None
    connection.status = "accepted"
    if connection.conversation is None:
        connection.conversation = Conversation()
        db.session.flush()
