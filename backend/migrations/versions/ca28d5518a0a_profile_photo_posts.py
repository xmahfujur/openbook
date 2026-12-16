"""Profile photo posts and existing profile photo discussions."""

from alembic import op
import sqlalchemy as sa

revision = "ca28d5518a0a"
down_revision = "78b52a9126dc"
branch_labels = depends_on = None


def upgrade():
    op.add_column("posts", sa.Column("photo_kind", sa.String(10)))
    op.add_column(
        "posts",
        sa.Column("profile_only", sa.Boolean(), nullable=False, server_default="false"),
    )


def downgrade():
    op.drop_column("posts", "profile_only")
    op.drop_column("posts", "photo_kind")
