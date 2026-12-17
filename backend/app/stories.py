"""24-hour photo and text stories. Never expose a permanent media asset ID."""

from datetime import timedelta
from io import BytesIO
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Form, Request, Response, UploadFile
from PIL import Image
from pydantic import AwareDatetime, BaseModel, Field, ValidationError
from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import aliased

from . import imgbb
from .access import active, allowed, blocked, friends
from .cache import images
from .cleanup import clean
from .community import people
from .config import settings
from .db import Session
from .media import MAX_BYTES, sanitize, serve_image, storage
from .models import Circle, CircleMember, Event, Story, StoryView, User
from .security import DB, Me, enabled, fail, limit, now

router = APIRouter(prefix="/stories")


class Sticker(BaseModel):
    kind: Literal["poll", "question", "countdown", "reaction"]
    title: str = Field(min_length=1, max_length=80)
    options: list[str] = Field(default_factory=list, max_length=2)
    ends: AwareDatetime | None = None


def parse_sticker(raw):
    if not raw:
        return None
    try:
        sticker = Sticker.model_validate_json(raw)
    except ValidationError:
        fail("Check the sticker fields.", 422)
    sticker.title = sticker.title.strip()
    if not sticker.title:
        fail("Give your sticker a title.", 422)
    if sticker.kind == "poll":
        sticker.options = [x.strip() for x in sticker.options]
        if len(set(sticker.options)) != 2 or any(
            not x or len(x) > 32 for x in sticker.options
        ):
            fail("Enter two different poll choices.", 422)
    elif sticker.kind == "countdown" and (not sticker.ends or sticker.ends <= now()):
        fail("Choose a future countdown time.", 422)
    return sticker.model_dump(mode="json")


def available(uid):
    source = aliased(Story)
    original = (
        select(source.id)
        .where(
            source.id == Story.source_id,
            source.allow_repost,
            source.expires > func.now(),
            source.audience == "public",
            active(source.author),
            ~blocked(uid, source.author),
            ~blocked(Story.author, source.author),
            allowed(uid, source.author, source.audience),
        )
        .correlate(Story)
        .exists()
    )
    close = (
        select(CircleMember.circle_id)
        .where(CircleMember.circle_id == Story.circle_id, CircleMember.user_id == uid)
        .exists()
    )
    return and_(
        Story.expires > func.now(),
        active(Story.author),
        ~blocked(uid, Story.author),
        or_(Story.source_id.is_(None), original),
        or_(
            allowed(uid, Story.author, Story.audience),
            and_(friends(uid, Story.author), close),
        ),
    )


def read(db, uid, sid, lock=False, archived=False):
    rule = available(uid)
    if archived:
        rule = or_(rule, and_(Story.author == uid, Story.archive))
    stmt = select(Story).where(Story.id == sid, rule)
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
    if row.archive and row.delete_url:
        db.add(Event(kind="imgbb.remove", payload={"url": row.delete_url}))
    db.delete(row)


def expire():
    # Visibility never depends on a background job. Remove old rows in batches.
    with Session.begin() as db:
        for row in db.scalars(
            select(Story)
            .where(Story.expires <= func.now(), ~Story.archive)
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
    audience: Literal["public", "friends", "private"] = Form("public"),
    circle_id: Annotated[UUID | None, Form()] = None,
    archive: bool = Form(False),
    allow_repost: bool = Form(False),
    sticker: str = Form("", max_length=2048),
    color: Literal["ocean", "sunset", "forest", "midnight", "berry"] = Form("ocean"),
    caption: str = Form("", max_length=280),
    photo: UploadFile | None = None,
):
    enabled(db, "stories")
    if photo:
        enabled(db, "uploads")
    if circle_id:
        if not db.scalar(
            select(Circle.id).where(Circle.id == circle_id, Circle.owner == me.id)
        ):
            fail("Choose one of your circles.", 422)
        audience = "private"
    widget = parse_sticker(sticker)
    caption = caption.strip() or (widget["title"] if widget and not photo else "")
    if not caption and not photo:
        fail("Add a photo or write something.", 422)
    uid = me.id
    limit(db, req, "story", str(uid), 20)
    row = Story(
        author=uid,
        audience=audience,
        color=color,
        caption=caption,
        circle_id=circle_id,
        archive=archive,
        allow_repost=allow_repost and audience == "public",
        sticker=widget,
    )
    if photo:
        data = sanitize(photo.file.read(MAX_BYTES + 1))
        row.object_key = "stories/" + uuid4().hex + ".webp"
        if settings.imgbb_api_key:
            row.provider_url, row.delete_url = imgbb.store(
                row.object_key.split("/")[-1],
                data,
                expiration=None if archive else 86400,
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
    if zone == "public":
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
        select(Story, StoryView.liked, StoryView.answer)
        .outerjoin(
            StoryView, and_(StoryView.story_id == Story.id, StoryView.viewer == uid)
        )
        .where(*pool, Story.author.in_(authors))
        .order_by(Story.created_at, Story.id)
    ).all()
    sources = {
        s.id: s
        for s in db.scalars(
            select(Story).where(
                Story.id.in_([s.source_id for s, _, _ in rows if s.source_id])
            )
        )
    }
    profiles = (
        people(
            db, {s.author for s, _, _ in rows} | {s.author for s in sources.values()}
        )
        if rows
        else {}
    )
    totals = {}
    poll_ids = [
        s.id
        for s, _, answer in rows
        if s.sticker and s.sticker["kind"] == "poll" and (answer or uid == s.author)
    ]
    if poll_ids:
        for sid, choice, n in db.execute(
            select(StoryView.story_id, StoryView.answer, func.count())
            .where(StoryView.story_id.in_(poll_ids), StoryView.answer.is_not(None))
            .group_by(StoryView.story_id, StoryView.answer)
        ):
            totals.setdefault(sid, {})[choice] = n
    return [
        {
            "id": s.id,
            "author": profiles[s.author],
            "caption": s.caption,
            "color": s.color,
            "photo": bool(sources.get(s.source_id, s).object_key),
            "audience": "Close Friends" if s.circle_id else s.audience,
            "sticker": s.sticker,
            "answer": answer,
            "votes": totals.get(s.id, {}),
            "can_repost": s.allow_repost and s.author != uid,
            "original": profiles.get(sources[s.source_id].author)
            if s.source_id
            else None,
            "created_at": s.created_at,
            "expires": s.expires,
            "seen": liked is not None,
            "liked": bool(liked),
        }
        for s, liked, answer in rows
        if s.author in profiles and (not s.source_id or s.source_id in sources)
    ]


@router.get("/archive")
def archive(db: DB, me: Me, offset: int = 0):
    rows = db.scalars(
        select(Story)
        .where(Story.author == me.id, Story.archive, Story.expires <= func.now())
        .order_by(Story.created_at.desc(), Story.id)
        .offset(max(offset, 0))
        .limit(30)
    )
    return [
        {
            "id": s.id,
            "caption": s.caption,
            "color": s.color,
            "photo": bool(s.object_key),
            "created_at": s.created_at,
            "audience": "Close Friends" if s.circle_id else s.audience,
        }
        for s in rows
    ]


@router.post("/{sid}/repost", status_code=201)
def repost(sid: UUID, req: Request, me: Me, db: DB):
    enabled(db, "stories")
    limit(db, req, "story", str(me.id), 20)
    db.execute(select(User.id).where(User.id == me.id).with_for_update())
    source = read(db, me.id, sid, lock=True)
    if (
        source.author == me.id
        or source.source_id
        or not source.allow_repost
        or source.audience != "public"
    ):
        fail("Reposting is not available.", 403)
    if db.scalar(select(Story.id).where(Story.author == me.id, Story.source_id == sid)):
        fail("Already shared.", 409)
    if (
        db.scalar(
            select(func.count())
            .select_from(Story)
            .where(Story.author == me.id, Story.expires > func.now())
        )
        >= 20
    ):
        fail("You can have up to 20 active stories.", 409)
    row = Story(
        author=me.id,
        audience="public",
        source_id=sid,
        caption=source.caption or "Shared a photo",
        color=source.color,
        expires=source.expires,
    )
    db.add(row)
    db.commit()
    return {"id": row.id}


@router.get("/{sid}/photo")
def image(sid: UUID, db: DB, me: Me, preview: bool = False):
    row = read(db, me.id, sid, archived=True)
    if row.source_id:
        row = read(db, me.id, row.source_id)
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
    answer: str | None = Field(None, max_length=180)
    liked: bool | None = None


@router.put("/{sid}/view")
def visit(sid: UUID, data: Visit, db: DB, me: Me):
    row = read(db, me.id, sid, lock=True)
    if me.id == row.author:
        return
    stmt = insert(StoryView).values(story_id=sid, viewer=me.id, liked=bool(data.liked))
    if data.answer is not None:
        answer = data.answer.strip()
        widget = row.sticker or {}
        kind = widget.get("kind")
        if (
            not answer
            or kind not in ("poll", "question", "reaction")
            or (kind == "poll" and answer not in widget["options"])
            or (kind == "reaction" and answer not in ("🔥", "❤️", "👏", "😂"))
        ):
            fail("Invalid response.", 422)
        db.execute(
            stmt.values(answer=answer).on_conflict_do_update(
                index_elements=["story_id", "viewer"], set_={"answer": answer}
            )
        )
    elif data.liked is None:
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
    if read(db, me.id, sid, archived=True).author != me.id:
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
        {"person": profiles[v.viewer], "liked": v.liked, "answer": v.answer}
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
