"""Add a unique conversation per accepted connection and direct messages."""
from alembic import op
import sqlalchemy as sa

revision = "f6c42db83b21"
down_revision = "e5b31ca72a10"
branch_labels = None
depends_on = None


def upgrade():
    """Create message tables and backfill every existing accepted connection's thread."""
    op.create_table("conversations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("connection_id", sa.Integer(), sa.ForeignKey("connections.id"), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    op.execute("INSERT INTO conversations (connection_id) SELECT id FROM connections WHERE status = 'accepted'")
    op.create_table("messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("conversation_id", sa.Integer(), sa.ForeignKey("conversations.id"), nullable=False),
        sa.Column("sender_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("read_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("char_length(btrim(content)) > 0 AND char_length(content) <= 5000", name="message_content_length"))
    op.create_index("message_conversation_cursor", "messages", ["conversation_id", "id"])
    op.create_index("message_unread", "messages", ["conversation_id"], postgresql_where=sa.text("read_at IS NULL"))


def downgrade():
    """Remove message content and conversation records without touching connection history."""
    op.drop_table("messages")
    op.drop_table("conversations")
