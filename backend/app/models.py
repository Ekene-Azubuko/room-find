from datetime import datetime, timezone

from .extensions import db


def utc_now():
    """Return an aware UTC timestamp for database defaults and updates."""
    return datetime.now(timezone.utc)


class User(db.Model):
    """Store account credentials and the user's editable profile."""

    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(255), unique=True, nullable=False)
    demo_key = db.Column(db.String(30), unique=True)
    password_hash = db.Column(db.Text, nullable=False)
    full_name = db.Column(db.String(100))
    bio = db.Column(db.Text)
    age = db.Column(db.Integer)
    occupation = db.Column(db.String(100))
    life_stage = db.Column(db.String(50))
    photo = db.Column(db.LargeBinary)
    onboarding_completed_at = db.Column(db.DateTime(timezone=True))
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now,
                           server_default=db.func.now())
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now,
                           onupdate=utc_now, server_default=db.func.now())
    housing_preference = db.relationship("HousingPreference", back_populates="user",
                                        uselist=False, cascade="all, delete-orphan",
                                        passive_deletes=True)
    lifestyle_preferences = db.relationship("LifestylePreference", back_populates="user",
                                            cascade="all, delete-orphan", passive_deletes=True)

    def public_identity(self):
        """Serialize only the account identity safe for public API responses."""
        return {"id": self.id, "email": self.email}


class HousingPreference(db.Model):
    """Store one set of housing answers and requirement flags per user."""

    __tablename__ = "housing_preferences"
    __table_args__ = (
        db.CheckConstraint("budget_min >= 0", name="housing_budget_min_nonnegative"),
        db.CheckConstraint("budget_max >= 0", name="housing_budget_max_nonnegative"),
        db.CheckConstraint("budget_min <= budget_max", name="housing_budget_order"),
        db.CheckConstraint("lease_months > 0", name="housing_lease_positive"),
    )

    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    city = db.Column(db.String(100))
    neighborhood = db.Column(db.String(200))
    budget_min = db.Column(db.Numeric(10, 2))
    budget_max = db.Column(db.Numeric(10, 2))
    move_in_date = db.Column(db.Date)
    lease_months = db.Column(db.Integer)
    city_is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    neighborhood_is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    budget_is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    move_in_is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    lease_is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now,
                           onupdate=utc_now, server_default=db.func.now())
    user = db.relationship("User", back_populates="housing_preference")


class LifestylePreference(db.Model):
    """Reserve NULL for unanswered values and no_preference for an explicit choice."""

    __tablename__ = "lifestyle_preferences"

    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    question_key = db.Column(db.String(50), primary_key=True)
    legacy_answers = db.Column(db.JSON)
    own_answer = db.Column(db.String(100))
    roommate_answer = db.Column(db.String(100))
    is_requirement = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now,
                           onupdate=utc_now, server_default=db.func.now())
    user = db.relationship("User", back_populates="lifestyle_preferences")


def lock_user(user_id):
    """Serialize account edits and refresh identity-map data after acquiring the lock."""
    return db.session.execute(db.select(User).where(User.id == user_id).with_for_update()
                              .execution_options(populate_existing=True)).scalar_one()


class Connection(db.Model):
    """Track one request attempt while preventing duplicate active unordered pairs."""

    __tablename__ = "connections"
    __table_args__ = (
        db.CheckConstraint("sender_id <> recipient_id", name="connection_not_self"),
        db.CheckConstraint("status IN ('pending', 'accepted', 'declined', 'withdrawn')", name="connection_status"),
        db.Index("connection_active_pair", db.func.least(db.column("sender_id"), db.column("recipient_id")),
                 db.func.greatest(db.column("sender_id"), db.column("recipient_id")), unique=True,
                 postgresql_where=db.text("status IN ('pending', 'accepted')")),
    )
    id = db.Column(db.Integer, primary_key=True)
    sender_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    recipient_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    status = db.Column(db.String(20), nullable=False, default="pending")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now, server_default=db.func.now())
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now,
                           onupdate=utc_now, server_default=db.func.now())
    notification_read_at = db.Column(db.DateTime(timezone=True))
    sender = db.relationship("User", foreign_keys=[sender_id])
    recipient = db.relationship("User", foreign_keys=[recipient_id])
    conversation = db.relationship("Conversation", back_populates="connection", uselist=False)


class ProfileSnapshot(db.Model):
    """Retain immutable matching answers reusable across directional action events."""

    __tablename__ = "profile_snapshots"
    __table_args__ = (db.UniqueConstraint("user_id", "digest", name="snapshot_user_digest"),)
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    digest = db.Column(db.String(64), nullable=False)
    answers = db.Column(db.JSON, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now, server_default=db.func.now())


class ConnectionEvent(db.Model):
    """Preserve directional request history without collecting message content."""

    __tablename__ = "connection_events"
    __table_args__ = (
        db.CheckConstraint("action IN ('requested', 'accepted', 'declined', 'withdrawn')", name="connection_event_action"),
    )
    id = db.Column(db.Integer, primary_key=True)
    connection_id = db.Column(db.Integer, db.ForeignKey("connections.id"), nullable=False, index=True)
    actor_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    candidate_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    action = db.Column(db.String(20), nullable=False)
    automatic = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    actor_snapshot_id = db.Column(db.Integer, db.ForeignKey("profile_snapshots.id"), nullable=False)
    candidate_snapshot_id = db.Column(db.Integer, db.ForeignKey("profile_snapshots.id"), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now, server_default=db.func.now())


class Conversation(db.Model):
    """Give each accepted connection a single private direct-message thread."""

    __tablename__ = "conversations"
    id = db.Column(db.Integer, primary_key=True)
    connection_id = db.Column(db.Integer, db.ForeignKey("connections.id"), nullable=False, unique=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now, server_default=db.func.now())
    connection = db.relationship("Connection", back_populates="conversation")


class Message(db.Model):
    """Store conversation text and the recipient's read timestamp separately from behavior events."""

    __tablename__ = "messages"
    __table_args__ = (
        db.CheckConstraint("char_length(btrim(content)) > 0 AND char_length(content) <= 5000", name="message_content_length"),
        db.Index("message_conversation_cursor", "conversation_id", "id"),
        db.Index("message_unread", "conversation_id", postgresql_where=db.text("read_at IS NULL")),
    )
    id = db.Column(db.Integer, primary_key=True)
    conversation_id = db.Column(db.Integer, db.ForeignKey("conversations.id"), nullable=False)
    sender_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    content = db.Column(db.Text, nullable=False)
    sent_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now, server_default=db.func.now())
    read_at = db.Column(db.DateTime(timezone=True))
    notification_read_at = db.Column(db.DateTime(timezone=True))
