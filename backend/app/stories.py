"""24-hour photo and text stories. Never expose a permanent media asset ID."""

from datetime import timedelta
from io import BytesIO
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Form, Request, Response, UploadFile
from PIL import Image
from pydantic import BaseModel
from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert

from . import imgbb
from .access import active, allowed, blocked, friends
from .cache import images
from .cleanup import clean
from .community import people
from .config import settings
from .db import Session
from .media import MAX_BYTES, sanitize, serve_image, storage
from .models import Event, Follow, Story, StoryView, User
from .security import DB, Me, enabled, fail, limit, now

router = APIRouter(prefix="/stories")


def available(uid):
    return and_(
        Story.expires > func.now(),
        active(Story.author),
        ~blocked(uid, Story.author),
        allowed(uid, Story.author, Story.audience),
    )


def read(db, uid, sid, lock=False):
    stmt = select(Story).where(Story.id == sid, available(uid))
    row = db.scalar(stmt.with_for_update(read=True) if lock else stmt)
    if not row:
        fail("This story is no longer available.")
    return row


def remove(db, row):
    if row.object_key:
        images.discard(row.object_key)
        images.discard("preview/" + row.object_key)
        if not row.provider_url:
            db.add(Event(kind="storage.delete", payload={"key": row.object_key}))
    db.delete(row)


def expire():
    # Visibility never depends on a background job. Remove old rows in batches.
    with Session.begin() as db:
        for row in db.scalars(
            select(Story)
            .where(Story.expires <= func.now())
            .order_by(Story.expires)
            .limit(100)
            .with_for_update(skip_locked=True)
        ):
            remove(db, row)
    if settings.bucket_configured:
        clean()


@router.post("", status_code=201)
def publish(
    req: Request,
    tasks: BackgroundTasks,
    me: Me,
    db: DB,
    audience: Literal["public", "friends", "private"] = Form("friends"),
    color: Literal["ocean", "sunset", "forest", "midnight", "berry"] = Form("ocean"),
    caption: str = Form("", max_length=280),
    photo: UploadFile | None = None,
):
    enabled(db, "stories")
    if photo:
        enabled(db, "uploads")
    caption = caption.strip()
    if not caption and not photo:
        fail("Add a photo or write something.", 422)
    uid = me.id
    limit(db, req, "story", str(uid), 20)
    row = Story(author=uid, audience=audience, color=color, caption=caption)
    if photo:
        data = sanitize(photo.file.read(MAX_BYTES + 1))
        row.object_key = "stories/" + uuid4().hex + ".webp"
        if settings.imgbb_api_key:
            row.provider_url, _ = imgbb.store(
                row.object_key.split("/")[-1], data, expiration=86400
            )
        else:
            storage().put_object(
                Bucket=settings.media_storage_bucket,
                Key=row.object_key,
                Body=data,
                ContentType="image/webp",
            )
    db.execute(select(User.id).where(User.id == uid).with_for_update())
    count = db.scalar(
        select(func.count())
        .select_from(Story)
        .where(Story.author == uid, Story.expires > func.now())
    )
    if count >= 20:
        if row.object_key and not row.provider_url:
            db.add(Event(kind="storage.delete", payload={"key": row.object_key}))
            db.commit()
        fail("You can have up to 20 active stories.", 409)
    row.created_at = now()
    row.expires = row.created_at + timedelta(hours=24)
    db.add(row)
    db.commit()
    if photo:
        images.put(row.object_key, data)
    tasks.add_task(expire)
    return {"id": row.id}


@router.get("")
def tray(db: DB, me: Me, zone: Literal["home", "public"] = "home"):
    uid = me.id
    pool = [available(uid)]
    if zone == "home":
        pool.append(
            or_(
                Story.author == uid,
                friends(uid, Story.author),
                Story.author.in_(select(Follow.target).where(Follow.source == uid)),
            )
        )
    else:
        pool.append(or_(Story.author == uid, Story.audience == "public"))
    # Select entire sequences so a prolific author cannot crowd out the tray.
    authors = (
        select(Story.author)
        .where(*pool)
        .group_by(Story.author)
        .order_by(
            (Story.author == uid).desc(),
            func.max(Story.created_at).desc(),
            Story.author,
        )
        .limit(50)
    )
    rows = db.execute(
        select(Story, StoryView.liked)
        .outerjoin(
            StoryView, and_(StoryView.story_id == Story.id, StoryView.viewer == uid)
        )
        .where(*pool, Story.author.in_(authors))
        .order_by(Story.created_at, Story.id)
    ).all()
    profiles = people(db, {s.author for s, _ in rows}) if rows else {}
    return [
        {
            "id": s.id,
            "author": profiles[s.author],
            "caption": s.caption,
            "color": s.color,
            "photo": bool(s.object_key),
            "audience": s.audience,
            "created_at": s.created_at,
            "expires": s.expires,
            "seen": liked is not None,
            "liked": bool(liked),
        }
        for s, liked in rows
        if s.author in profiles
    ]


@router.get("/{sid}/photo")
def image(sid: UUID, db: DB, me: Me, preview: bool = False):
    row = read(db, me.id, sid)
    if not row.object_key:
        fail()
    db.close()
    if not preview:
        return serve_image(row.object_key, row.provider_url)
    key = "preview/" + row.object_key
    data = images.get(key)
    if data is None:
        full = serve_image(row.object_key, row.provider_url)
        with Image.open(BytesIO(full.body)) as photo:
            photo.thumbnail((256, 400))
            output = BytesIO()
            photo.save(output, "WEBP", quality=75)
            data = output.getvalue()
        images.put(key, data)
    return Response(data, media_type="image/webp")


class Visit(BaseModel):
    liked: bool | None = None


@router.put("/{sid}/view")
def visit(sid: UUID, data: Visit, db: DB, me: Me):
    row = read(db, me.id, sid, lock=True)
    if me.id == row.author:
        return
    stmt = insert(StoryView).values(story_id=sid, viewer=me.id, liked=bool(data.liked))
    if data.liked is None:
        db.execute(stmt.on_conflict_do_nothing())
    else:
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=["story_id", "viewer"], set_={"liked": data.liked}
            )
        )
    db.commit()


@router.get("/{sid}/viewers")
def viewers(sid: UUID, db: DB, me: Me, offset: int = 0):
    if read(db, me.id, sid).author != me.id:
        fail()
    rows = db.scalars(
        select(StoryView)
        .where(
            StoryView.story_id == sid,
            active(StoryView.viewer),
            ~blocked(me.id, StoryView.viewer),
        )
        .order_by(StoryView.created_at.desc(), StoryView.viewer)
        .offset(max(0, offset))
        .limit(50)
    ).all()
    profiles = people(db, [v.viewer for v in rows]) if rows else {}
    return [
        {"person": profiles[v.viewer], "liked": v.liked}
        for v in rows
        if v.viewer in profiles
    ]


@router.delete("/{sid}")
def delete_story(sid: UUID, db: DB, me: Me, tasks: BackgroundTasks):
    row = db.scalar(
        select(Story).where(Story.id == sid, Story.author == me.id).with_for_update()
    )
    if not row:
        fail()
    remove(db, row)
    db.commit()
    if settings.bucket_configured:
        tasks.add_task(clean)


if __name__ == "__main__":
    expire()
