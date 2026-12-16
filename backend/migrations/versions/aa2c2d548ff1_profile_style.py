"""Profile appearance choices."""
from alembic import op
import sqlalchemy as sa

revision = "aa2c2d548ff1"
down_revision = "86caa9c371e1"
branch_labels = None
depends_on = None


def upgrade():
    for name, value in (("profile_theme", "classic"), ("accent", "blue")):
        op.add_column("user_profiles", sa.Column(name, sa.String(12), server_default=value, nullable=False))


def downgrade():
    op.drop_column("user_profiles", "accent")
    op.drop_column("user_profiles", "profile_theme")
