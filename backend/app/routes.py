"""Authenticated discovery of registered and seeded roommates."""
from flask import Blueprint, g, jsonify, request, send_file
from io import BytesIO
from sqlalchemy.orm import selectinload
from werkzeug.exceptions import BadRequest, NotFound

from .auth.security import login_required
from .demo import DEMO_KEYS
from .recommendation_fixtures import FIXTURE_KEYS
from .extensions import db
from .models import Connection, Conversation, Message, User, utc_now
from .messaging import (conversation_query, conversation_summaries, find_conversation, positive_query_integer,
                        serialize_message, unread_counts)
from .matching import match, match_candidates
from .connections import active_connections, change_request, relationship, send_request
from .serialization import utc_timestamp
from .validation import json_object, nullable_text, reject_unknown_fields
from .preferences.validation import WRITABLE_FIELDS
from .preferences.routes import serialize_lifestyle

discovery = Blueprint("discovery", __name__)
VISIBLE_DEMO_KEYS = DEMO_KEYS + FIXTURE_KEYS


def serialize_roommate(user):
    """Expose only the profile fields needed by the discovery interface."""
    housing = user.housing_preference
    return {"id": user.id, "full_name": user.full_name or "Roommate", "age": user.age,
            "occupation": user.occupation, "bio": user.bio, "life_stage": user.life_stage,
            "photo_url": f"/images/{user.demo_key}.jpg" if user.demo_key in VISIBLE_DEMO_KEYS else f"/api/roommates/{user.id}/photo" if user.photo else "/images/silhouette.svg", "is_demo": user.demo_key in VISIBLE_DEMO_KEYS,
            "housing": {"city": housing.city, "neighborhood": housing.neighborhood,
                        "budget_min": str(housing.budget_min) if housing.budget_min is not None else None, "budget_max": str(housing.budget_max) if housing.budget_max is not None else None,
                        "move_in_date": housing.move_in_date.isoformat() if housing.move_in_date else None, "lease_months": housing.lease_months} if housing else None,
            "answers": [serialize_lifestyle(answer) for answer in sorted(user.lifestyle_preferences, key=lambda row: row.question_key)],
            "lifestyle": {answer.question_key: answer.own_answer for answer in user.lifestyle_preferences}}


def discovery_pool():
    """Include registered candidates only when both accounts completed onboarding."""
    visible = User.demo_key.in_(VISIBLE_DEMO_KEYS)
    if g.user.onboarding_completed_at is not None:
        visible |= User.demo_key.is_(None) & User.onboarding_completed_at.is_not(None)
    return visible


def ranked_candidates():
    """Batch-load the viewer and candidates and apply the existing mutual matcher."""
    query = db.select(User).where((User.id == g.user.id) | discovery_pool()).options(
        selectinload(User.housing_preference), selectinload(User.lifestyle_preferences))
    users = db.session.scalars(query.order_by(User.id)).all()
    profiles = {user.id: matching_answers(user) for user in users}
    return users, match_candidates(g.user.id, profiles, include_conflicts=True)


@discovery.get("/roommates")
@login_required
def list_roommates():
    """List the demo catalog and rankable registered roommates without scores."""
    users, matches = ranked_candidates()
    users = [user for user in users if user.id != g.user.id
             and (user.demo_key in VISIBLE_DEMO_KEYS or user.id in matches)]
    response = jsonify({"roommates": [serialize_roommate(user) for user in users]})
    response.headers["Cache-Control"] = "no-store"
    return response


@discovery.get("/roommates/<int:roommate_id>")
@login_required
def get_roommate(roommate_id):
    """Return a discoverable roommate or an existing connection participant."""
    user = accessible_roommate(roommate_id)
    connection = db.session.execute(active_connections(g.user.id).where(
        (Connection.sender_id == roommate_id) | (Connection.recipient_id == roommate_id))).scalar_one_or_none()
    response = jsonify({"roommate": serialize_roommate(user), "relationship": relationship(connection, g.user.id),
                        "compatibility": match(matching_answers(g.user), matching_answers(user), include_conflicts=True)})
    response.headers["Cache-Control"] = "no-store"
    return response


def accessible_roommate(roommate_id):
    """Allow discoverable profiles and retain participant access after preference changes."""
    connected = active_connections(g.user.id).where(
        (Connection.sender_id == roommate_id) | (Connection.recipient_id == roommate_id)).exists()
    query = db.select(User, connected).where(
        User.id == roommate_id, User.id != g.user.id, discovery_pool() | connected
    ).options(selectinload(User.housing_preference), selectinload(User.lifestyle_preferences))
    row = db.session.execute(query).one_or_none()
    if row is None:
        raise NotFound("Roommate profile not found.")
    user, is_connected = row
    if not is_connected and user.demo_key is None:
        if match(matching_answers(g.user), matching_answers(user), include_conflicts=True) is None:
            raise NotFound("Roommate profile not found.")
    return user


@discovery.get("/roommates/<int:roommate_id>/photo")
@login_required
def get_roommate_photo(roommate_id):
    """Serve a normalized portrait only to an authorized profile viewer."""
    user = accessible_roommate(roommate_id)
    if not user.photo:
        raise NotFound("No profile photo has been uploaded.")
    response = send_file(BytesIO(user.photo), mimetype="image/jpeg")
    response.headers["Cache-Control"] = "private, no-store"
    return response


def matching_answers(user):
    """Translate eagerly loaded ORM rows without converting Decimal amounts or dates."""
    housing = user.housing_preference
    return {"housing": {field: getattr(housing, field) for field in WRITABLE_FIELDS} if housing else {},
            "lifestyle": {row.question_key: {"own_answer": row.own_answer,
                                            "roommate_answer": row.roommate_answer,
                                            "is_requirement": row.is_requirement}
                          for row in user.lifestyle_preferences}}


@discovery.get("/recommendations")
@login_required
def recommendations():
    """Rank visible same-city candidates against the signed-in user's saved answers."""
    users, matches = ranked_candidates()
    connections = db.session.execute(active_connections(g.user.id)).scalars().all()
    by_person = {row.recipient_id if row.sender_id == g.user.id else row.sender_id: row for row in connections}
    results = [{"roommate": serialize_roommate(user), **matches[user.id],
                "relationship": relationship(by_person.get(user.id), g.user.id)}
               for user in users if user.id in matches]
    # A conflict ranks below even a 0% match that meets both sets of must-haves.
    results.sort(key=lambda result: (
        not (result["viewer_to_candidate"]["requirements_passed"]
             and result["candidate_to_viewer"]["requirements_passed"]),
        -result["mutual_score"], result["roommate"]["id"],
    ))
    response = jsonify({"recommendations": results})
    response.headers["Cache-Control"] = "no-store"
    return response


@discovery.after_request
def private_discovery_response(response):
    """Keep authenticated profile and connection data out of shared caches."""
    response.headers["Cache-Control"] = "no-store"
    return response


def serialize_connection(connection):
    """Return connection state and the other participant's public profile."""
    other = connection.recipient if connection.sender_id == g.user.id else connection.sender
    return {"id": connection.id, "sender_id": connection.sender_id, "recipient_id": connection.recipient_id,
            "notification_unread": connection.notification_read_at is None and (
                connection.recipient_id == g.user.id if connection.status == "pending"
                else connection.status == "accepted" and connection.sender_id == g.user.id),
            "status": connection.status, "created_at": utc_timestamp(connection.created_at),
            "updated_at": utc_timestamp(connection.updated_at), "roommate": serialize_roommate(other),
            "relationship": relationship(connection, g.user.id)}


@discovery.post("/connections")
@login_required
def create_connection_request():
    """Send a request, or establish a connection when both people independently request it."""
    data = json_object()
    reject_unknown_fields(data, {"recipient_id"})
    recipient_id = data.get("recipient_id")
    if type(recipient_id) is not int or recipient_id <= 0:
        raise BadRequest("recipient_id must be a positive integer.")
    connection, created = send_request(g.user.id, recipient_id)
    return jsonify({"connection": serialize_connection(connection)}), 201 if created else 200


@discovery.get("/connections")
@login_required
def list_connections():
    """List incoming requests, sent requests and accepted relationships for the current user."""
    query = active_connections(g.user.id).order_by(Connection.updated_at.desc(), Connection.id.desc())
    for participant in (Connection.sender, Connection.recipient):
        query = query.options(selectinload(participant).selectinload(User.housing_preference),
                              selectinload(participant).selectinload(User.lifestyle_preferences))
    groups = {"incoming": [], "outgoing": [], "accepted": []}
    for connection in db.session.execute(query).scalars():
        group = "accepted" if connection.status == "accepted" else "outgoing" if connection.sender_id == g.user.id else "incoming"
        groups[group].append(serialize_connection(connection))
    if request.args.get("activity") == "1":
        # An outgoing reply must not replace the most recent incoming preview.
        threads = conversation_query(g.user.id).with_only_columns(Conversation.id)
        latest = db.select(db.func.max(Message.id)).where(
            Message.conversation_id.in_(threads), Message.sender_id != g.user.id
        ).group_by(Message.conversation_id)
        groups["messages"] = [
            {**serialize_message(row), "notification_unread": row.read_at is None and row.notification_read_at is None}
            for row in db.session.scalars(db.select(Message).where(Message.id.in_(latest)))]
    return jsonify(groups)


@discovery.post("/connections/read")
@login_required
def read_activity():
    """Mark only the viewer's displayed notifications, leaving newer activity untouched."""
    data = json_object()
    reject_unknown_fields(data, {"incoming", "accepted", "messages"})
    for ids in data.values():
        if not isinstance(ids, list) or any(type(i) is not int or not 0 < i <= 2147483647 for i in ids):
            raise BadRequest("Expected a list of positive notification IDs.")
    now = utc_now()
    for key, status, owner in (("incoming", "pending", Connection.recipient_id),
                               ("accepted", "accepted", Connection.sender_id)):
        if data.get(key):
            # Preserve the action timestamp used to sort the feed.
            db.session.execute(db.update(Connection).where(
                Connection.id.in_(data[key]), Connection.status == status,
                owner == g.user.id, Connection.notification_read_at.is_(None)
            ).values(notification_read_at=now, updated_at=Connection.updated_at))
    if data.get("messages"):
        threads = conversation_query(g.user.id).with_only_columns(Conversation.id)
        db.session.execute(db.update(Message).where(
            Message.id.in_(data["messages"]), Message.sender_id != g.user.id,
            Message.conversation_id.in_(threads), Message.notification_read_at.is_(None)
        ).values(notification_read_at=now))
    db.session.commit()
    return jsonify({"ok": True})


@discovery.post("/connections/<int:connection_id>/<action>")
@login_required
def update_connection_request(connection_id, action):
    """Apply an authorized accept, decline or withdrawal to a pending request."""
    actions = {"accept": "accepted", "decline": "declined", "withdraw": "withdrawn"}
    if action not in actions:
        raise NotFound("Connection action not found.")
    reject_unknown_fields(json_object(), set())
    connection = change_request(connection_id, g.user.id, actions[action])
    return jsonify({"connection": serialize_connection(connection)})


def serialize_conversation(conversation, latest=None, unread_count=0):
    """Describe an authorized conversation and its other participant."""
    connection = conversation.connection
    other = connection.recipient if connection.sender_id == g.user.id else connection.sender
    return {"id": conversation.id, "connection_id": connection.id,
            "created_at": utc_timestamp(conversation.created_at), "roommate": serialize_roommate(other),
            "latest_message": serialize_message(latest) if latest else None, "unread_count": unread_count}


@discovery.get("/conversations")
@login_required
def list_conversations():
    """Return this user's accepted conversations with latest-message and unread summaries."""
    conversations, latest, counts = conversation_summaries(g.user.id)
    return jsonify({"conversations": [serialize_conversation(row, latest.get(row.id), counts.get(row.id, 0))
                                      for row in conversations]})


@discovery.get("/conversations/unread-count")
@login_required
def get_unread_count():
    """Return the total and per-thread count of unread incoming messages."""
    counts = unread_counts(g.user.id)
    return jsonify({"unread_count": sum(counts.values()), "conversations": [
        {"conversation_id": key, "unread_count": count} for key, count in sorted(counts.items())]})


@discovery.get("/conversations/<int:conversation_id>/messages")
@login_required
def get_messages(conversation_id):
    """Read chronological messages using bounded older-history or newer-message cursors."""
    conversation = find_conversation(conversation_id, g.user.id)
    reject_unknown_fields(request.args, {"before_id", "after_id", "limit"})
    limit = positive_query_integer("limit", default=50, maximum=100)
    before = positive_query_integer("before_id")
    after = positive_query_integer("after_id")
    if before is not None and after is not None:
        raise BadRequest("Use before_id or after_id, not both.")
    query = db.select(Message).where(Message.conversation_id == conversation.id)
    if before is not None:
        query = query.where(Message.id < before)
    if after is not None:
        query = query.where(Message.id > after)
    query = query.order_by(Message.id.asc() if after is not None else Message.id.desc()).limit(limit + 1)
    rows = db.session.execute(query).scalars().all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    if after is None:
        rows.reverse()
    return jsonify({"conversation": serialize_conversation(conversation),
                    "messages": [serialize_message(row) for row in rows], "has_more": has_more,
                    "next_before_id": rows[0].id if has_more and after is None else None,
                    "next_after_id": rows[-1].id if rows else after})


@discovery.post("/conversations/<int:conversation_id>/messages")
@login_required
def send_message(conversation_id):
    """Persist bounded message text only for a current participant in an accepted connection."""
    conversation = find_conversation(conversation_id, g.user.id, lock=True)
    request.max_content_length = 32768
    data = json_object()
    reject_unknown_fields(data, {"content"})
    content = nullable_text(data.get("content"), "content", 5000, trim=True, allow_blank=False)
    if content is None:
        raise BadRequest("Message content is required.")
    message = Message(conversation_id=conversation.id, sender_id=g.user.id, content=content)
    db.session.add(message)
    db.session.commit()
    return jsonify({"message": serialize_message(message)}), 201


@discovery.post("/conversations/<int:conversation_id>/read")
@login_required
def mark_messages_read(conversation_id):
    """Mark only incoming messages through the last displayed message as read."""
    find_conversation(conversation_id, g.user.id, lock=True)
    data = json_object()
    reject_unknown_fields(data, {"through_id"})
    through_id = data.get("through_id")
    if type(through_id) is not int or through_id <= 0:
        raise BadRequest("through_id must be a positive message ID.")
    message = db.session.execute(db.select(Message.id).where(
        Message.id == through_id, Message.conversation_id == conversation_id)).scalar_one_or_none()
    if message is None:
        raise BadRequest("through_id must identify a message in this conversation.")
    result = db.session.execute(db.update(Message).where(Message.conversation_id == conversation_id,
        Message.sender_id != g.user.id, Message.id <= through_id, Message.read_at.is_(None)).values(read_at=utc_now()))
    db.session.commit()
    return jsonify({"marked_read": result.rowcount})
