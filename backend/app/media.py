from functools import lru_cache
from io import BytesIO
from uuid import UUID, uuid4

import boto3
from botocore.config import Config
from fastapi import APIRouter, Response, UploadFile
from PIL import Image, ImageOps
from sqlalchemy import and_, or_, select

from .access import active, allowed, blocked, visible
from .cache import images
from .config import settings
from .models import Asset, Attachment, Post, Privacy, Profile, Report
from .security import DB, Me, fail

router = APIRouter()
MAX_BYTES = 5 * 1024**2


@lru_cache
def storage():
    if not settings.media:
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
            cleaned = ImageOps.exif_transpose(im).convert("RGB")
            data = BytesIO()
            cleaned.save(data, "WEBP", quality=85)
            return data.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        fail("Choose a valid JPEG, PNG or WebP image.", 422)


@router.post("/media")
def upload(file: UploadFile, db: DB, me: Me):
    client = storage()
    data = sanitize(file.file.read(MAX_BYTES + 1))
    key = "uploads/" + uuid4().hex + ".webp"
    client.put_object(
        Bucket=settings.media_storage_bucket,
        Key=key,
        Body=data,
        ContentType="image/webp",
    )
    row = Asset(owner=me.id, object_key=key)
    db.add(row)
    db.commit()
    return {"id": row.id}


@router.get("/media/{aid}")
def download(aid: UUID, db: DB, me: Me):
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
        if not db.scalar(profile) and not db.scalar(post):
            reported = (
                select(Report.id)
                .join(Attachment, Attachment.post_id == Report.post_id)
                .where(~Report.resolved, Attachment.asset_id == aid)
            )
            if me.role != "admin" or not db.scalar(reported):
                fail()
    cached = images.get(asset.object_key)
    if cached is not None:
        return Response(cached, media_type="image/webp")
    stream = storage().get_object(
        Bucket=settings.media_storage_bucket, Key=asset.object_key
    )["Body"]
    try:
        data = stream.read()
        images.put(asset.object_key, data)
        return Response(data, media_type="image/webp")
    finally:
        stream.close()
