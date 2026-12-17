"""Retry pending object deletions using the provider recorded at upload."""

from sqlalchemy import select

from . import cloud_media
from .cache import images
from .config import settings
from .db import Session
from .media import storage
from .models import Event


def clean(batch=50):
    if not settings.remote_storage:
        return
    cloud = Event.payload["key"].astext.startswith(cloud_media.PREFIX)
    for _ in range(batch):
        with Session.begin() as db:
            event = db.scalar(
                select(Event)
                .where(
                    Event.kind == "storage.delete",
                    ~Event.processed,
                    cloud | settings.bucket_configured,
                    ~cloud | bool(settings.cloudinary_url),
                )
                .order_by(Event.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if not event:
                return
            key = event.payload["key"]
            if key.startswith(cloud_media.PREFIX):
                cloud_media.destroy(key)
            else:
                storage().delete_object(Bucket=settings.media_storage_bucket, Key=key)
            images.discard(key)
            event.processed = True


if __name__ == "__main__":
    clean()
