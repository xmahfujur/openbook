"""Post comment audience and AI disclosure."""

import sqlalchemy as sa
from alembic import op

revision = "48d12e93ca65"
down_revision = "cfde9a7c59be"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "posts",
        sa.Column(
            "comment_scope", sa.String(12), server_default="everyone", nullable=False
        ),
    )
    op.add_column(
        "posts",
        sa.Column("ai_label", sa.Boolean(), server_default="false", nullable=False),
    )
    op.create_check_constraint(
        "ck_posts_comment_scope",
        "posts",
        "comment_scope IN ('everyone','friends','off')",
    )


def downgrade():
    op.drop_constraint("ck_posts_comment_scope", "posts", type_="check")
    op.drop_column("posts", "ai_label")
    op.drop_column("posts", "comment_scope")
