"""chat_sync

Revision ID: e365e86be021
Revises: 210a014d015b
Create Date: 2026-12-18 02:20:17.833608

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "e365e86be021"
down_revision: Union[str, Sequence[str], None] = "210a014d015b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "chat_keys",
        sa.Column("previous", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column("chat_keys", sa.Column("backup", sa.String(length=80), nullable=True))
    op.add_column(
        "chat_keys",
        sa.Column("archive", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "user_sessions", sa.Column("chat_device", sa.String(length=44), nullable=True)
    )
    op.add_column(
        "user_sessions", sa.Column("chat_packet", sa.String(length=140), nullable=True)
    )
    # Existing envelopes were checked against the account directory at send time.
    op.execute("""
        UPDATE chat_keys AS k SET previous = h.pubs
        FROM (
            SELECT c.user_id, jsonb_agg(DISTINCT p.value) AS pubs
            FROM chat_letters AS l
            CROSS JOIN LATERAL jsonb_each_text(l.envelope->'recipients') AS p
            JOIN chat_keys AS c ON c.user_id::text = p.key
            WHERE p.value <> c.public AND (l.expires IS NULL OR l.expires > now())
            GROUP BY c.user_id
        ) AS h
        WHERE k.user_id = h.user_id
    """)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("user_sessions", "chat_packet")
    op.drop_column("user_sessions", "chat_device")
    op.drop_column("chat_keys", "archive")
    op.drop_column("chat_keys", "backup")
    op.drop_column("chat_keys", "previous")
