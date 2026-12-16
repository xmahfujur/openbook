"""Maintain the association between a profile photo and its discussion."""

from sqlalchemy import select

from .models import Asset, Attachment, Event, Post, Privacy, Profile
from .security import fail, now


def change_photo(db, profile, kind, image, audience=None):
    uid = profile.user_id
    previous = getattr(profile, kind)
    if previous == image:
        return
    if image:
        if not db.scalar(
            select(Asset.id)
            .where(Asset.owner == uid, Asset.id == image)
            .with_for_update()
        ):
            fail()
        if db.scalar(select(Attachment.post_id).where(Attachment.asset_id == image)):
            fail("Crop or upload a new copy to change this photo.", 409)
        rules = db.get(Privacy, uid)
        post = Post(
            author=uid, body="", audience=audience or rules.audience, photo_kind=kind
        )
        db.add(post)
        db.flush()
        db.add(Attachment(post_id=post.id, asset_id=image, position="0"))
        db.add(Event(kind="post.created", payload={"post": str(post.id)}))
    # Legacy pictures have no published update. Retire the discussion when replaced.
    if previous:
        legacy = db.scalar(
            select(Post)
            .join(Attachment, Attachment.post_id == Post.id)
            .where(
                Post.profile_only,
                Post.author == uid,
                Post.photo_kind == kind,
                Attachment.asset_id == previous,
            )
        )
        if legacy:
            legacy.deleted_at = now()
    setattr(profile, kind, image)


def delete_post(db, post):
    if post.photo_kind:
        profile = db.get(Profile, post.author, with_for_update=True)
        image = db.scalar(
            select(Attachment.asset_id).where(Attachment.post_id == post.id)
        )
        if profile and getattr(profile, post.photo_kind) == image:
            setattr(profile, post.photo_kind, None)
    post.deleted_at = now()
