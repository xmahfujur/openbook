"""photo_uploads

Revision ID: 3aa7be584f68
Revises: f8a48e5a75b1
Create Date: 2026-12-14 21:40:45.301309

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "3aa7be584f68"
down_revision: Union[str, Sequence[str], None] = "f8a48e5a75b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("comments", sa.Column("image", sa.Uuid(), nullable=True))
    op.create_index(
        "ix_comment_image",
        "comments",
        ["image"],
        unique=False,
        postgresql_where=sa.text("image IS NOT NULL"),
    )
    op.create_foreign_key(
        "fk_comments_image",
        "comments",
        "media_assets",
        ["image"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("media_assets", sa.Column("provider_url", sa.Text(), nullable=True))
    op.add_column("media_assets", sa.Column("delete_url", sa.Text(), nullable=True))
    op.add_column("messages", sa.Column("image", sa.Uuid(), nullable=True))
    op.create_index(
        "ix_message_image",
        "messages",
        ["image"],
        unique=False,
        postgresql_where=sa.text("image IS NOT NULL"),
    )
    op.create_foreign_key(
        "fk_messages_image",
        "messages",
        "media_assets",
        ["image"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("fk_messages_image", "messages", type_="foreignkey")
    op.drop_index(
        "ix_message_image",
        table_name="messages",
        postgresql_where=sa.text("image IS NOT NULL"),
    )
    op.drop_column("messages", "image")
    op.drop_column("media_assets", "delete_url")
    op.drop_column("media_assets", "provider_url")
    op.drop_constraint("fk_comments_image", "comments", type_="foreignkey")
    op.drop_index(
        "ix_comment_image",
        table_name="comments",
        postgresql_where=sa.text("image IS NOT NULL"),
    )
    op.drop_column("comments", "image")
    # ### end Alembic commands ###
