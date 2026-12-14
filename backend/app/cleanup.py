"""Retry private bucket deletes committed with account removal."""

from sqlalchemy import select

from .cache import images
from .config import settings
from .db import Session
from .media import storage
from .models import Event


def clean(batch=50):
    for _ in range(batch):
        with Session.begin() as db:
            event = db.scalar(
                select(Event)
                .where(Event.kind == "storage.delete", ~Event.processed)
                .order_by(Event.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if not event:
                return
            key = event.payload["key"]
            storage().delete_object(Bucket=settings.media_storage_bucket, Key=key)
            images.discard(key)
            event.processed = True


if __name__ == "__main__":
    clean()
