"""spaces

Revision ID: 86caa9c371e1
Revises: 7f112734bca2
Create Date: 2026-12-16 15:45:13.329026

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "86caa9c371e1"
down_revision: Union[str, Sequence[str], None] = "7f112734bca2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "anonymous_questions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("sender", sa.Uuid(), nullable=False),
        sa.Column("target", sa.Uuid(), nullable=False),
        sa.Column("body", sa.String(length=350), nullable=False),
        sa.Column("answer", sa.String(length=1200), nullable=True),
        sa.Column("muted", sa.Boolean(), nullable=False),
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
        sa.ForeignKeyConstraint(["sender"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["target"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_anonymous_questions_target"),
        "anonymous_questions",
        ["target", "created_at"],
        unique=False,
    )
    op.create_table(
        "circles",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=50), nullable=False),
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
        sa.ForeignKeyConstraint(["owner"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner", "name"),
    )
    op.create_table(
        "vault_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.Uuid(), nullable=False),
        sa.Column("ciphertext", sa.Text(), nullable=False),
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
        sa.ForeignKeyConstraint(["owner"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_vault_items_owner"),
        "vault_items",
        ["owner", "created_at"],
        unique=False,
    )
    op.create_table(
        "vaults",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("salt", sa.String(length=32), nullable=False),
        sa.Column("proof", sa.String(length=160), nullable=False),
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
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )
    op.create_table(
        "circle_members",
        sa.Column("circle_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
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
        sa.ForeignKeyConstraint(["circle_id"], ["circles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("circle_id", "user_id"),
    )
    op.create_table(
        "collaborations",
        sa.Column("post_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("accepted", sa.Boolean(), nullable=False),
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
        sa.ForeignKeyConstraint(["post_id"], ["posts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("post_id", "user_id"),
    )
    op.create_index(
        op.f("ix_collaborations_user_id"), "collaborations", ["user_id"], unique=False
    )
    op.add_column(
        "feed_preferences",
        sa.Column("mix", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "feed_preferences", sa.Column("mood", sa.String(length=20), nullable=True)
    )
    op.add_column(
        "feed_preferences",
        sa.Column("mood_until", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("posts", sa.Column("circle_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_posts_circle_id",
        "posts",
        "circles",
        ["circle_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column(
        "user_profiles",
        sa.Column("questions", sa.Boolean(), server_default="false", nullable=False),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("user_profiles", "questions")
    # WARNING: constraint name is None; this directive will fail as
    # rendered.  Add a name, or use a naming convention; see
    # https://alembic.sqlalchemy.org/en/latest/naming.html
    op.drop_constraint("fk_posts_circle_id", "posts", type_="foreignkey")
    op.drop_column("posts", "circle_id")
    op.drop_column("feed_preferences", "mood_until")
    op.drop_column("feed_preferences", "mood")
    op.drop_column("feed_preferences", "mix")
    op.drop_index(op.f("ix_collaborations_user_id"), table_name="collaborations")
    op.drop_table("collaborations")
    op.drop_table("circle_members")
    op.drop_table("vaults")
    op.drop_index(op.f("ix_vault_items_owner"), table_name="vault_items")
    op.drop_table("vault_items")
    op.drop_table("circles")
    op.drop_index(
        op.f("ix_anonymous_questions_target"), table_name="anonymous_questions"
    )
    op.drop_table("anonymous_questions")
