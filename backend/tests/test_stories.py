from datetime import timedelta
from io import BytesIO
from uuid import UUID

from conftest import Client, member
from PIL import Image

from app import imgbb
from app.config import settings
from app.db import Session
from app.models import Story, StoryView
from app.security import now
from app.stories import expire


def who(c):
    return c.get("me").json()["person"]["id"]


def post(c, audience="friends", **kw):
    result = c.post("stories", data={"caption": "My day", "audience": audience}, **kw)
    assert result.status_code == 201, result.text
    return result.json()["id"]


def test_story_audience_likes_and_deletion():
    a, b, c = member("ana"), member("ben"), member("cam")
    assert Client().get("stories").status_code == 401
    assert a.post("stories", data={"caption": "  "}).status_code == 422
    assert a.post("stories", data={"caption": "x" * 281}).status_code == 422
    assert (
        a.post("stories", data={"caption": "x", "color": "unsafe"}).status_code == 422
    )
    only, friends, public = post(a, "private"), post(a), post(a, "public")
    assert [s["id"] for s in b.get("stories").json()] == [public]
    assert [s["id"] for s in b.get("stories?zone=public").json()] == [public]
    assert b.post(f"connections/{who(a)}/request").is_success
    assert a.post(f"connections/{who(b)}/accept").is_success
    assert [s["id"] for s in b.get("stories").json()] == [friends, public]
    assert b.put(f"stories/{only}/view", json={}).status_code == 404
    path = "stories/" + friends
    assert c.put(path + "/view", json={}).status_code == 404
    assert b.put(path + "/view", json={"liked": True}).is_success
    assert b.put(path + "/view", json={}).is_success
    assert b.get("stories").json()[0]["seen"]
    assert b.get(path + "/viewers").status_code == 404
    viewers = a.get(path + "/viewers").json()
    assert len(viewers) == 1 and viewers[0]["liked"]
    assert b.put(path + "/view", json={"liked": False}).is_success
    assert not a.get(path + "/viewers").json()[0]["liked"]
    assert b.delete(path).status_code == 404
    assert a.delete(path).is_success
    assert b.put(path + "/view", json={}).status_code == 404
    assert a.post(f"connections/{who(b)}/block").is_success
    assert not b.get("stories?zone=public").json()


def test_photo_gate_expiry_and_cleanup(monkeypatch):
    a, b = member("ana"), member("ben")
    monkeypatch.setattr(settings, "imgbb_api_key", "test")

    def store(name, data, expiration):
        assert expiration == 86400 and data.startswith(b"RIFF")
        return "https://i.ibb.co/temporary.webp", "delete"

    monkeypatch.setattr(imgbb, "store", store)
    buf = BytesIO()
    Image.new("RGB", (50, 80)).save(buf, "PNG")
    photo = {"photo": ("s.png", buf.getvalue(), "image/png")}
    private = post(a, "private", files=photo)
    assert b.get(f"stories/{private}/photo").status_code == 404
    result = a.post("stories", data={"audience": "public"}, files=photo)
    assert result.is_success, result.text
    sid = result.json()["id"]
    path = "stories/" + sid
    assert "i.ibb.co" not in a.get("stories").text
    assert b.get(path + "/photo").headers["content-type"] == "image/webp"
    assert b.get(path + "/photo?preview=true").headers["content-type"] == "image/webp"
    assert b.put(path + "/view", json={}).is_success
    with Session.begin() as db:
        story = db.get(Story, UUID(sid))
        assert story.expires - story.created_at == timedelta(hours=24)
        story.expires = now() - timedelta(seconds=2)
    assert not b.get("stories?zone=public").json()
    assert b.get(path + "/photo").status_code == 404
    assert a.get(path + "/photo").status_code == 404
    assert b.get(path + "/photo?preview=true").status_code == 404
    assert a.get(path + "/viewers").status_code == 404
    assert b.put(path + "/view", json={}).status_code == 404
    expire()
    with Session() as db:
        assert not db.get(Story, UUID(sid))
        assert not db.query(StoryView).count()
        assert db.get(Story, UUID(private))
