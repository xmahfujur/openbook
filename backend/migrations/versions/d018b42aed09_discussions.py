"""Comment likes, gallery layouts and public verification."""

from alembic import op
import sqlalchemy as sa

revision = "d018b42aed09"
down_revision = "b0c18d966178"
branch_labels = depends_on = None


def upgrade():
    op.add_column(
        "users",
        sa.Column("blue_badge", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column(
        "posts",
        sa.Column("layout", sa.String(16), server_default="collage", nullable=False),
    )
    op.create_check_constraint(
        "ck_post_layout", "posts", "layout IN ('collage','carousel')"
    )
    op.create_table(
        "comment_likes",
        sa.Column(
            "comment_id",
            sa.Uuid(),
            sa.ForeignKey("comments.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        *(
            sa.Column(
                name,
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            )
            for name in ("created_at", "updated_at")
        ),
    )


def downgrade():
    op.drop_table("comment_likes")
    op.drop_constraint("ck_post_layout", "posts", type_="check")
    op.drop_column("posts", "layout")
    op.drop_column("users", "blue_badge")
