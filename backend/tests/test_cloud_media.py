from io import BytesIO
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import pytest
from conftest import member
from fastapi import HTTPException
from PIL import Image

from app import cloud_media, imgbb, media, video
from app.cleanup import clean
from app.config import settings
from app.db import Session
from app.models import Asset, Event, Reel


@pytest.fixture
def hosted(monkeypatch):
    monkeypatch.setattr(
        settings, "cloudinary_url", "cloudinary://123:sample-only@test-cloud"
    )
    blobs = {}

    def put(source, *, public_id, resource_type, type, **kw):
        assert type == "authenticated" and public_id.startswith("openbook/")
        blobs[public_id] = source.read() if resource_type == "image" else b"clip"
        return {
            "public_id": public_id,
            "format": "webp" if resource_type == "image" else "mp4",
            "type": type,
        }

    def remove(public_id, *, type, invalidate, **kw):
        assert type == "authenticated" and invalidate
        blobs.pop(public_id, None)
        return {"result": "ok"}

    monkeypatch.setattr(cloud_media.cloudinary.uploader, "upload", put)
    monkeypatch.setattr(cloud_media.cloudinary.uploader, "destroy", remove)
    return blobs


def test_imgbb_priority_and_cloudinary_fallback(monkeypatch, hosted):
    monkeypatch.setattr(settings, "imgbb_api_key", "mock")
    monkeypatch.setattr(imgbb, "store", lambda *a, **kw: ("url", "delete"))
    assert media.store_photo(b"test")[0].startswith("imgbb/") and not hosted

    def offline(*a, **kw):
        raise HTTPException(502)

    monkeypatch.setattr(imgbb, "store", offline)
    a, b = member("ana"), member("ben")
    buf = BytesIO()
    Image.new("RGB", (32, 32)).save(buf, "PNG")
    image = ("image.png", buf.getvalue(), "image/png")
    result = a.post("media", files={"file": image})
    assert result.status_code == 200 and "cloudinary" not in result.text
    aid = result.json()["id"]
    with Session() as db:
        asset = db.get(Asset, UUID(aid))
        assert (
            asset.object_key.startswith("cloudinary/uploads/")
            and not asset.provider_url
        )
        media.images.discard(asset.object_key)

    def get(url, maximum):
        return hosted[parse_qs(urlsplit(url).query)["public_id"][0]]

    monkeypatch.setattr(imgbb, "download", get)
    assert b.get("media/" + aid).status_code == 404
    assert a.get("media/" + aid).content.startswith(b"RIFF")
    story = a.post("stories", files={"photo": image}).json()["id"]
    assert len(hosted) == 2
    assert a.delete("stories/" + story).is_success
    assert len(hosted) == 1


def test_private_reel_signed_playback_and_cleanup(monkeypatch, tmp_path, hosted):
    a, b = member("ana"), member("ben")
    monkeypatch.setattr(settings, "media_storage_bucket", "legacy")

    def render(*args):
        args[-1](tmp_path / "clip.mp4")
        return []

    monkeypatch.setattr(video, "render", render)
    assert a.get("reels/options").json()["ready"]
    rid = a.post(
        "reels", files={"clip": ("clip.mp4", b"test")}, data={"audience": "private"}
    ).json()["id"]
    path = "reels/" + rid
    assert b.get(path + "/play", follow_redirects=False).status_code == 404
    result = a.get(path + "/play", follow_redirects=False)
    assert result.status_code == 307
    link = result.headers["location"]
    assert "sample-only" not in link and urlsplit(link).hostname == "api.cloudinary.com"
    q = parse_qs(urlsplit(link).query)
    assert q["type"] == ["authenticated"] and q["signature"]
    assert 295 <= int(q["expires_at"][0]) - int(q["timestamp"][0]) <= 301
    with Session() as db:
        assert db.get(Reel, UUID(rid)).object_key.startswith("cloudinary/reels/")
    assert len(hosted) == 1
    assert a.delete(path).is_success and not hosted


def test_unconfigured_provider_keeps_cleanup_pending(hosted):
    with Session.begin() as db:
        db.add(Event(kind="storage.delete", payload={"key": "reels/old.mp4"}))
    clean()
    with Session() as db:
        assert (
            db.query(Event).filter_by(kind="storage.delete", processed=False).count()
            == 1
        )
