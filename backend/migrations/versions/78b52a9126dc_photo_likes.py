"""Individual likes for photos attached to a post."""

from alembic import op
import sqlalchemy as sa

revision = "78b52a9126dc"
down_revision = "d018b42aed09"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "photo_likes",
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("posts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "asset_id",
            sa.Uuid(),
            sa.ForeignKey("media_assets.id", ondelete="CASCADE"),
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
    op.drop_table("photo_likes")
