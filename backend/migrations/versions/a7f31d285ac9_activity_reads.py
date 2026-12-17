"""Keep notification reads separate from conversation receipts."""
from alembic import op
import sqlalchemy as sa

revision = "a7f31d285ac9"
down_revision = "f6c42db83b21"
branch_labels = None
depends_on = None


def upgrade():
    """Track the recipient's read time for each current notification."""
    for table in ("connections", "messages"):
        op.add_column(table, sa.Column("notification_read_at", sa.DateTime(timezone=True)))


def downgrade():
    """Remove only notification read timestamps."""
    for table in ("connections", "messages"):
        op.drop_column(table, "notification_read_at")
