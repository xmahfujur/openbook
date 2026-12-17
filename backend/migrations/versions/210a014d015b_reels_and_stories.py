"""reels_and_stories

Revision ID: 210a014d015b
Revises: b383f266b1da
Create Date: 2026-12-18 00:46:15.546253

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "210a014d015b"
down_revision: str | Sequence[str] | None = "b383f266b1da"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "reels",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("author", sa.Uuid(), nullable=False),
        sa.Column("audience", sa.String(length=32), nullable=False),
        sa.Column("caption", sa.String(length=500), nullable=False),
        sa.Column("object_key", sa.String(length=120), nullable=False),
        sa.Column("soundtrack", sa.String(length=40), nullable=False),
        sa.Column("subtitles", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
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
        sa.CheckConstraint("audience IN ('public','friends','private')"),
        sa.ForeignKeyConstraint(["author"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("object_key"),
    )
    op.create_index(op.f("ix_reels_author"), "reels", ["author"], unique=False)
    op.create_index("ix_reels_recent", "reels", ["created_at", "id"], unique=False)
    op.create_table(
        "reel_likes",
        sa.Column("reel_id", sa.Uuid(), nullable=False),
        sa.Column("viewer", sa.Uuid(), nullable=False),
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
        sa.ForeignKeyConstraint(["reel_id"], ["reels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["viewer"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("reel_id", "viewer"),
    )
    # Only replace the original, untouched default. Never rewrite a post or story.
    op.execute(
        "UPDATE user_privacy_settings SET audience='public' WHERE audience='friends' AND updated_at=created_at"
    )
    op.add_column("stories", sa.Column("delete_url", sa.Text()))
    op.add_column("stories", sa.Column("circle_id", sa.Uuid(), nullable=True))
    op.add_column("stories", sa.Column("source_id", sa.Uuid(), nullable=True))
    op.add_column(
        "stories",
        sa.Column("archive", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column(
        "stories",
        sa.Column("allow_repost", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column(
        "stories",
        sa.Column("sticker", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_index(
        op.f("ix_stories_source_id"), "stories", ["source_id"], unique=False
    )
    op.create_foreign_key(
        "story_circle_fk",
        "stories",
        "circles",
        ["circle_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "story_source_fk",
        "stories",
        "stories",
        ["source_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.add_column(
        "story_views", sa.Column("answer", sa.String(length=180), nullable=True)
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("story_views", "answer")
    op.drop_constraint("story_source_fk", "stories", type_="foreignkey")
    op.drop_constraint("story_circle_fk", "stories", type_="foreignkey")
    op.drop_column("stories", "delete_url")
    op.drop_index(op.f("ix_stories_source_id"), table_name="stories")
    op.drop_column("stories", "sticker")
    op.drop_column("stories", "allow_repost")
    op.drop_column("stories", "archive")
    op.drop_column("stories", "source_id")
    op.drop_column("stories", "circle_id")
    op.drop_table("reel_likes")
    op.drop_index("ix_reels_recent", table_name="reels")
    op.drop_index(op.f("ix_reels_author"), table_name="reels")
    op.drop_table("reels")
    # ### end Alembic commands ###
