import json
from datetime import timedelta
from uuid import UUID

from conftest import member
from test_ranking import friend, who

from app import reels, video
from app.config import settings
from app.db import Session
from app.models import Story
from app.security import now
from app.stories import expire


def test_stickers():
    a, b, c = member("alice"), member("bobby"), member("carol")
    assert a.get("me").json()["privacy"]["audience"] == "public"
    pid = a.post("posts", json={"body": "Good morning!"}).json()["id"]
    for order in ("ranked", "latest"):
        assert b.get("feed?order=" + order).json()["items"][0]["id"] == pid
    widget = json.dumps({"kind": "poll", "title": "Tea?", "options": ["Yes", "No"]})
    sid = a.post("stories", data={"sticker": widget, "allow_repost": True}).json()["id"]
    path = "stories/" + sid
    assert b.get("stories").json()[0]["audience"] == "public"
    assert b.put(path + "/view", json={"answer": "invalid"}).status_code == 422
    for vote in ("Yes", "No"):
        assert b.put(path + "/view", json={"answer": vote}).is_success
    assert a.get("stories").json()[0]["votes"] == {"No": 1}
    assert c.get("stories").json()[0]["votes"] == {}
    assert a.get(path + "/viewers").json()[0]["answer"] == "No"
    assert b.post(path + "/repost").status_code == 201
    assert b.post(path + "/repost").status_code == 409
    assert c.get("stories").json()[1]["original"]["username"] == "alice"
    assert a.delete(path).is_success
    assert not c.get("stories").json()


def test_archive_and_circle():
    a, b, c = member("ana"), member("ben"), member("cat")
    friend(a, b)
    cid = a.put("spaces/circles", json={"name": "Family", "members": [who(b)]}).json()[
        "id"
    ]
    sid = a.post(
        "stories",
        data={
            "caption": "Family",
            "archive": True,
            "circle_id": cid,
            "allow_repost": True,
        },
    ).json()["id"]
    assert b.get("stories").json()[0]["audience"] == "Close Friends"
    assert not c.get("stories").json()
    assert b.post(f"stories/{sid}/repost").status_code == 403
    assert a.post(f"studio/highlights/{sid}").status_code == 404
    assert a.delete("spaces/circles/" + cid).is_success
    assert not b.get("stories").json()
    with Session.begin() as db:
        db.get(Story, UUID(sid)).expires = now() - timedelta(seconds=5)
    expire()
    assert not a.get("stories").json()
    assert not b.get("stories/archive").json()
    assert a.get("stories/archive").json()[0]["id"] == sid


def test_video_pipeline(tmp_path, monkeypatch):
    monkeypatch.setattr(reels, "LOCAL", tmp_path)
    monkeypatch.setattr(settings, "groq_api_key", "test")

    def caption(path):
        assert path.read_bytes()[:4] == b"RIFF"
        return [{"start": 0, "end": 1, "text": "Test subtitle"}]

    monkeypatch.setattr(video, "transcribe", caption)
    a, b = member("ana"), member("ben")
    assert a.get("reels/sound/Heartbeat").content.startswith(b"RIFF")
    assert a.post("reels", files={"clip": ("test.mp4", b"bad")}).status_code == 422
    src = tmp_path / "input.mp4"
    video.run(
        [
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x240:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440",
            "-t",
            "2",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            str(src),
        ]
    )
    post = a.post(
        "reels",
        files={"clip": ("test.mp4", src.read_bytes())},
        data={
            "audience": "friends",
            "start": 0.2,
            "duration": 1.3,
            "look": "Mono",
            "track": "Night train",
            "captions": True,
        },
    )
    assert post.status_code == 201, post.text
    path = "reels/" + post.json()["id"]
    assert not b.get("reels").json()
    assert b.get(path + "/play").status_code == 404
    friend(a, b)
    assert b.get(path + "/play", headers={"Range": "bytes=0-99"}).status_code == 206
    assert b.put(path + "/like?liked=true").is_success
    item = a.get("reels").json()[0]
    assert item["likes"] == 1 and item["subtitles"][0]["text"] == "Test subtitle"
    assert b.delete(path).status_code == 404
    assert a.delete(path).is_success
    assert not list((tmp_path / "reels").glob("*"))
