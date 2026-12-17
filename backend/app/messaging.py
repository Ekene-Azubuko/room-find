"""Participant-scoped message queries, cursor validation and unread summaries."""
from flask import request
from sqlalchemy.orm import joinedload, selectinload
from werkzeug.exceptions import BadRequest, NotFound

from .extensions import db
from .models import Connection, Conversation, Message, User
from .serialization import utc_timestamp


def conversation_query(user_id):
    """Scope every thread read to one participant in an accepted connection."""
    return db.select(Conversation).join(Connection).where(Connection.status == "accepted",
        (Connection.sender_id == user_id) | (Connection.recipient_id == user_id))


def find_conversation(conversation_id, user_id, lock=False):
    """Authorize thread access and optionally serialize writes to preserve cursor order."""
    query = conversation_query(user_id).where(Conversation.id == conversation_id)
    if lock:
        # Lock before assigning a message ID, so later committed IDs never hide an earlier in-flight message.
        query = query.with_for_update(of=Conversation)
    conversation = db.session.execute(query).scalar_one_or_none()
    if conversation is None:
        raise NotFound("Conversation not found.")
    return conversation


def serialize_message(message):
    """Expose a message only after its conversation has passed participant authorization."""
    return {"id": message.id, "conversation_id": message.conversation_id, "sender_id": message.sender_id,
            "content": message.content, "sent_at": utc_timestamp(message.sent_at), "read_at": utc_timestamp(message.read_at)}


def unread_counts(user_id):
    """Aggregate unread messages from other participants without leaking unrelated threads."""
    rows = db.session.execute(db.select(Message.conversation_id, db.func.count(Message.id))
        .join(Conversation, Message.conversation_id == Conversation.id).join(Connection)
        .where(Connection.status == "accepted",
               (Connection.sender_id == user_id) | (Connection.recipient_id == user_id),
               Message.sender_id != user_id, Message.read_at.is_(None))
        .group_by(Message.conversation_id)).all()
    return dict(rows)


def conversation_summaries(user_id):
    """Load participant profiles, latest messages and unread counts in batched queries."""
    query = conversation_query(user_id)
    for participant in (Connection.sender, Connection.recipient):
        base = joinedload(Conversation.connection).joinedload(participant)
        query = query.options(base.selectinload(User.housing_preference), base.selectinload(User.lifestyle_preferences))
    conversations = db.session.execute(query).scalars().all()
    latest_ids = db.select(db.func.max(Message.id)).where(
        Message.conversation_id.in_([row.id for row in conversations])).group_by(Message.conversation_id)
    latest = {message.conversation_id: message for message in db.session.execute(
        db.select(Message).where(Message.id.in_(latest_ids))).scalars()}
    counts = unread_counts(user_id)
    conversations.sort(key=lambda row: (latest[row.id].sent_at if row.id in latest else row.created_at, row.id), reverse=True)
    return conversations, latest, counts


def positive_query_integer(name, default=None, maximum=None):
    """Reject ambiguous or invalid cursor parameters instead of silently truncating them."""
    values = request.args.getlist(name)
    if not values:
        return default
    if len(values) != 1 or not values[0].isascii() or not values[0].isdecimal():
        raise BadRequest(f"{name} must be a positive integer.")
    value = int(values[0])
    if value <= 0 or value > (maximum or 2147483647):
        raise BadRequest(f"{name} is outside the supported range.")
    return value
