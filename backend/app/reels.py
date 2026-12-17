"""Reels are private objects. Resolve access again at playback, before signing."""

import shutil
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Form, Request, Response, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import and_, delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert

from . import cloud_media, video
from .access import active, allowed, blocked
from .cleanup import clean
from .community import people
from .config import settings
from .media import storage
from .models import Event, Reel, ReelLike
from .security import DB, Me, enabled, fail, limit

router = APIRouter(prefix="/reels")
LOCAL = Path(__file__).resolve().parents[1] / ".private-media"


def visible(uid):
    return and_(
        active(Reel.author),
        ~blocked(uid, Reel.author),
        allowed(uid, Reel.author, Reel.audience),
    )


def get(db, uid, rid):
    reel = db.scalar(select(Reel).where(Reel.id == rid, visible(uid)))
    if not reel:
        fail()
    return reel


@router.get("/options")
def options(me: Me):
    return {
        "ready": settings.remote_storage or not settings.production,
        "captions": bool(settings.groq_api_key),
        "sounds": list(video.LOOPS),
        "looks": list(video.FILTERS),
    }


@router.get("/sound/{name}")
def preview(name: str, me: Me):
    return Response(video.sound(name), media_type="audio/wav")


@router.post("", status_code=201)
def publish(
    req: Request,
    me: Me,
    db: DB,
    clip: UploadFile,
    start: float = Form(0, ge=0, le=7200),
    duration: float = Form(60, ge=0.5, le=60),
    look: str = Form("Natural"),
    track: str = Form(""),
    mute: bool = Form(False),
    captions: bool = Form(False),
    audience: Literal["public", "friends", "private"] = Form("public"),
    caption: str = Form("", max_length=500),
):
    enabled(db, "uploads")
    enabled(db, "posts")
    if not options(me)["ready"]:
        fail("Video storage is not connected yet.", 503)
    limit(db, req, "reel", str(me.id), 8)
    key = "reels/" + uuid4().hex + ".mp4"
    if settings.cloudinary_url:
        key = cloud_media.PREFIX + key

    def save(path):
        if key.startswith(cloud_media.PREFIX):
            cloud_media.upload(key, str(path))
        elif settings.bucket_configured:
            with path.open("rb") as body:
                storage().put_object(
                    Bucket=settings.media_storage_bucket,
                    Key=key,
                    Body=body,
                    ContentType="video/mp4",
                    CacheControl="private, no-store",
                )
        elif not settings.production:
            target = LOCAL / key
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(path, target)

    subtitles = video.render(
        clip.file, start, duration, look, track, mute, captions, save
    )
    row = Reel(
        author=me.id,
        caption=caption.strip(),
        audience=audience,
        object_key=key,
        subtitles=subtitles,
        soundtrack=track or ("Muted" if mute else "Original audio"),
    )
    db.add(row)
    try:
        db.commit()
    except Exception:
        db.rollback()
        if key.startswith(cloud_media.PREFIX):
            db.add(Event(kind="storage.delete", payload={"key": key}))
            db.commit()
            clean()
        elif settings.bucket_configured:
            storage().delete_object(Bucket=settings.media_storage_bucket, Key=key)
        else:
            (LOCAL / key).unlink(missing_ok=True)
        raise
    return {"id": row.id}


@router.get("")
def page(db: DB, me: Me, before: datetime | None = None, after_id: UUID | None = None):
    likes = (
        select(func.count())
        .select_from(ReelLike)
        .where(ReelLike.reel_id == Reel.id)
        .scalar_subquery()
    )
    liked = (
        select(ReelLike.viewer)
        .where(ReelLike.reel_id == Reel.id, ReelLike.viewer == me.id)
        .exists()
    )
    q = select(Reel, likes, liked).where(visible(me.id))
    if before and after_id:
        q = q.where(tuple_(Reel.created_at, Reel.id) < tuple_(before, after_id))
    rows = db.execute(
        q.order_by(Reel.created_at.desc(), Reel.id.desc()).limit(12)
    ).all()
    authors = people(db, {r.author for r, _, _ in rows}) if rows else {}
    return [
        {
            "id": r.id,
            "author": authors[r.author],
            "audience": r.audience,
            "caption": r.caption,
            "created_at": r.created_at,
            "subtitles": r.subtitles,
            "soundtrack": r.soundtrack,
            "likes": count,
            "liked": mine,
        }
        for r, count, mine in rows
        if r.author in authors
    ]


@router.get("/{rid}/play")
def play(rid: UUID, db: DB, me: Me):
    key = get(db, me.id, rid).object_key
    if key.startswith(cloud_media.PREFIX):
        return RedirectResponse(cloud_media.temporary_url(key))
    if settings.bucket_configured:
        return RedirectResponse(
            storage().generate_presigned_url(
                "get_object",
                Params={"Bucket": settings.media_storage_bucket, "Key": key},
                ExpiresIn=300,
            )
        )
    if settings.production or not (LOCAL / key).is_file():
        fail()
    return FileResponse(LOCAL / key, media_type="video/mp4")


@router.put("/{rid}/like")
def like(rid: UUID, liked: bool, db: DB, me: Me):
    get(db, me.id, rid)
    if liked:
        db.execute(
            insert(ReelLike).values(reel_id=rid, viewer=me.id).on_conflict_do_nothing()
        )
    else:
        db.execute(
            delete(ReelLike).where(ReelLike.reel_id == rid, ReelLike.viewer == me.id)
        )
    db.commit()


@router.delete("/{rid}")
def remove(rid: UUID, db: DB, me: Me, tasks: BackgroundTasks):
    reel = get(db, me.id, rid)
    if reel.author != me.id:
        fail()
    if reel.object_key.startswith(cloud_media.PREFIX) or settings.bucket_configured:
        db.add(Event(kind="storage.delete", payload={"key": reel.object_key}))
        tasks.add_task(clean)
    elif not settings.production:
        tasks.add_task((LOCAL / reel.object_key).unlink, missing_ok=True)
    db.delete(reel)
    db.commit()
