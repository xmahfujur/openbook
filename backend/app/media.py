from functools import lru_cache
from io import BytesIO
from uuid import UUID, uuid4

import boto3
from botocore.config import Config
from fastapi import APIRouter, HTTPException, Request, Response, UploadFile
from PIL import Image, ImageOps
from sqlalchemy import and_, or_, select

from . import cloud_media, imgbb
from .access import active, allowed, blocked, friends, visible
from .cache import images
from .config import settings
from .models import Asset, Attachment, Comment, Message, Post, Privacy, Profile, Report
from .security import DB, Me, enabled, fail, limit, staff_role

router = APIRouter()
MAX_BYTES = 5 * 1024**2


@lru_cache
def storage():
    if not settings.bucket_configured:
        fail("Media storage is not configured. Text posts are available.", 503)
    return boto3.client(
        "s3",
        endpoint_url=settings.media_storage_endpoint,
        region_name=settings.media_storage_region,
        aws_access_key_id=settings.media_storage_access_key,
        aws_secret_access_key=settings.media_storage_secret_key,
        config=Config(
            connect_timeout=5,
            read_timeout=10,
            retries={"max_attempts": 1},
            signature_version="s3v4",
        ),
    )


def sanitize(raw):
    if len(raw) > MAX_BYTES:
        fail("Maximum image size is 5 MB.", 413)
    try:
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
            if im.width * im.height > 16000000:
                fail("Maximum image resolution is 16 megapixels.", 413)
            im.thumbnail((2048, 2048))
            cleaned = ImageOps.exif_transpose(im).convert(
                "RGBA" if im.has_transparency_data else "RGB"
            )
            data = BytesIO()
            cleaned.save(data, "WEBP", quality=85)
            if data.tell() > MAX_BYTES:
                fail("Choose a smaller image.", 413)
            return data.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        fail("Choose a valid JPEG, PNG or WebP image.", 422)


@router.post("/media")
def upload(file: UploadFile, req: Request, db: DB, me: Me):
    return store_upload(file, req, db, me.id, me.id)


def store_photo(data, *, story=False, archive=False):
    """Return storage key and optional ImgBB URLs for a validated WebP."""
    name = uuid4().hex + ".webp"
    key = ("stories/" if story else "uploads/") + name
    if settings.imgbb_api_key:
        try:
            if story:
                url, delete = imgbb.store(
                    name, data, expiration=None if archive else 86400
                )
            else:
                url, delete = imgbb.store(name, data)
            return (key if story else "imgbb/" + name), url, delete
        except HTTPException as exc:
            if exc.status_code != 502 or not settings.cloudinary_url:
                raise
    if settings.cloudinary_url:
        key = cloud_media.PREFIX + key
        source = BytesIO(data)
        source.name = name
        cloud_media.upload(key, source)
    else:
        storage().put_object(
            Bucket=settings.media_storage_bucket,
            Key=key,
            Body=data,
            ContentType="image/webp",
        )
    return key, None, None


def store_upload(file, req, db, actor, owner):
    enabled(db, "uploads")
    if not settings.media:
        fail("Media storage is not configured. Text posts are available.", 503)
    limit(db, req, "upload", str(actor), 90)
    data = sanitize(file.file.read(MAX_BYTES + 1))
    key, url, delete = store_photo(data)
    row = Asset(owner=owner, object_key=key, provider_url=url, delete_url=delete)
    db.add(row)
    db.commit()
    if row.provider_url or key.startswith(cloud_media.PREFIX):
        images.put(row.object_key, data)
    return {"id": row.id}


@router.get("/media/{aid}")
def download(aid: UUID, db: DB, me: Me, preview: bool = False):
    asset = db.get(Asset, aid)
    if not asset:
        fail()
    if asset.owner != me.id:
        profile = (
            select(Profile.user_id)
            .join(Privacy, Privacy.user_id == Profile.user_id)
            .where(
                Profile.user_id == asset.owner,
                active(asset.owner),
                ~blocked(me.id, asset.owner),
                or_(
                    Profile.avatar == aid,
                    and_(
                        Profile.cover == aid,
                        allowed(me.id, Profile.user_id, Privacy.visibility),
                    ),
                ),
            )
        )
        post = (
            select(Attachment.asset_id)
            .join(Post)
            .where(Attachment.asset_id == aid, visible(me.id))
        )
        comment = (
            select(Comment.id)
            .join(Post, Post.id == Comment.post_id)
            .where(
                Comment.image == aid,
                active(Comment.author),
                ~blocked(me.id, Comment.author),
                visible(me.id),
            )
        )
        chat = select(Message.id).where(
            Message.image == aid,
            Message.target == me.id,
            Message.source == asset.owner,
            active(asset.owner),
            friends(me.id, asset.owner),
            ~blocked(me.id, asset.owner),
        )
        from .models import Board
        from .studio import extras

        showcased = (
            any(
                h["image"] == str(aid)
                for h in extras(db, me.id, asset.owner).get("highlights", [])
            )
            if db.scalar(select(active(asset.owner) & ~blocked(me.id, asset.owner)))
            else False
        )
        board = select(Board.id).where(
            Board.image == aid,
            Board.state == "active",
            ~Board.private,
            active(Board.owner),
            ~blocked(me.id, Board.owner),
        )
        if not showcased and not db.scalar(
            select(
                or_(
                    profile.exists(),
                    post.exists(),
                    comment.exists(),
                    chat.exists(),
                    board.exists(),
                )
            )
        ):
            reported = (
                select(Report.id)
                .join(Attachment, Attachment.post_id == Report.post_id)
                .where(~Report.resolved, Attachment.asset_id == aid)
            )
            if staff_role(me) not in ("owner", "moderator", "manager") or not db.scalar(
                reported
            ):
                fail()
    key, url = asset.object_key, asset.provider_url
    db.close()
    if preview:
        thumb_key = "search/" + key
        data = images.get(thumb_key)
        if data is None:
            with Image.open(BytesIO(serve_image(key, url).body)) as source:
                source.thumbnail((440, 640))
                output = BytesIO()
                source.save(output, "WEBP", quality=74)
                data = output.getvalue()
            images.put(thumb_key, data)
        return Response(data, media_type="image/webp")
    return serve_image(key, url)


def serve_image(key, url):
    cached = images.get(key)
    if cached is not None:
        return Response(cached, media_type="image/webp")
    if url or key.startswith(cloud_media.PREFIX):
        data = imgbb.fetch(url, MAX_BYTES) if url else cloud_media.photo(key, MAX_BYTES)
        images.put(key, data)
        return Response(data, media_type="image/webp")
    stream = storage().get_object(Bucket=settings.media_storage_bucket, Key=key)["Body"]
    try:
        data = stream.read()
        images.put(key, data)
        return Response(data, media_type="image/webp")
    finally:
        stream.close()
