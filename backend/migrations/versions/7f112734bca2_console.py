"""console

Revision ID: 7f112734bca2
Revises: 48d12e93ca65
Create Date: 2026-12-16 10:37:59.575643

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7f112734bca2"
down_revision: Union[str, Sequence[str], None] = "48d12e93ca65"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "feature_pauses",
        sa.Column("feature", sa.String(length=24), nullable=False),
        sa.Column("actor", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["actor"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("feature"),
    )
    op.add_column(
        "posts", sa.Column("sponsor_until", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "posts",
        sa.Column(
            "sponsor_paused", sa.Boolean(), server_default="false", nullable=False
        ),
    )
    op.create_index(
        "ix_sponsorship",
        "posts",
        ["sponsor_until"],
        unique=False,
        postgresql_where=sa.text("sponsor_until IS NOT NULL"),
    )
    op.add_column(
        "users",
        sa.Column("official", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column("users", sa.Column("staff_role", sa.String(length=16), nullable=True))
    op.create_check_constraint(
        "ck_staff_role",
        "users",
        "staff_role IN ('manager','moderator','publisher','developer')",
    )
    op.create_check_constraint(
        "ck_official_identity",
        "users",
        "NOT official OR (staff_role IS NULL AND role = 'member')",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("ck_official_identity", "users", type_="check")
    op.drop_constraint("ck_staff_role", "users", type_="check")
    op.drop_column("users", "staff_role")
    op.drop_column("users", "official")
    op.drop_index(
        "ix_sponsorship",
        table_name="posts",
        postgresql_where=sa.text("sponsor_until IS NOT NULL"),
    )
    op.drop_column("posts", "sponsor_paused")
    op.drop_column("posts", "sponsor_until")
    op.drop_table("feature_pauses")
