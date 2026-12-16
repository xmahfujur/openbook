"""Link existing photos after servers understand profile-only discussions."""

from alembic import op

revision = "cfde9a7c59be"
down_revision = "ca28d5518a0a"
branch_labels = depends_on = None


def upgrade():
    # Existing photos get a comment thread, never a new timeline announcement.
    # Reuse the existing post when the asset already belongs to one.
    op.execute("""
        WITH photos AS (
          SELECT DISTINCT ON (a.id) a.id AS image, a.owner, a.created_at, x.kind, x.audience
          FROM user_profiles p
          JOIN user_privacy_settings r ON p.user_id=r.user_id
          CROSS JOIN LATERAL (VALUES ('avatar',p.avatar,'public'), ('cover',p.cover,r.visibility))
            AS x(kind,image,audience)
          JOIN media_assets a ON a.id=x.image AND a.owner=p.user_id
          WHERE NOT EXISTS(SELECT 1 FROM post_media pm WHERE pm.asset_id=a.id)
          ORDER BY a.id,x.kind
        ), prepared AS (
          SELECT gen_random_uuid() AS id, photos.* FROM photos
        ), inserted AS (
          INSERT INTO posts (id,author,body,audience,photo_kind,profile_only,created_at)
          SELECT id,owner,'',audience,kind,true,created_at FROM prepared RETURNING id
        )
        INSERT INTO post_media(post_id,asset_id,position)
        SELECT i.id,p.image,'0' FROM inserted i JOIN prepared p ON p.id=i.id
    """)


def downgrade():
    op.execute("DELETE FROM posts WHERE profile_only")
