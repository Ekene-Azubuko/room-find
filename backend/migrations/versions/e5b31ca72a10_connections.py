"""Add connection attempts and immutable directional questionnaire history."""
from alembic import op
import sqlalchemy as sa

revision = "e5b31ca72a10"
down_revision = "d4a12f09b731"
branch_labels = None
depends_on = None


def upgrade():
    """Create connection state, reusable snapshots and action history."""
    op.create_table("connections",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("sender_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recipient_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("sender_id <> recipient_id", name="connection_not_self"),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'declined', 'withdrawn')", name="connection_status"))
    op.create_index("ix_connections_sender_id", "connections", ["sender_id"])
    op.create_index("ix_connections_recipient_id", "connections", ["recipient_id"])
    op.execute("CREATE UNIQUE INDEX connection_active_pair ON connections "
               "(LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) "
               "WHERE status IN ('pending', 'accepted')")
    op.create_table("profile_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "digest", name="snapshot_user_digest"))
    op.create_table("connection_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("connection_id", sa.Integer(), sa.ForeignKey("connections.id"), nullable=False),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("candidate_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("automatic", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("actor_snapshot_id", sa.Integer(), sa.ForeignKey("profile_snapshots.id"), nullable=False),
        sa.Column("candidate_snapshot_id", sa.Integer(), sa.ForeignKey("profile_snapshots.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("action IN ('requested', 'accepted', 'declined', 'withdrawn')", name="connection_event_action"))
    op.create_index("ix_connection_events_connection_id", "connection_events", ["connection_id"])


def downgrade():
    """Remove this increment's history and connection tables."""
    op.drop_table("connection_events")
    op.drop_table("profile_snapshots")
    op.drop_table("connections")
