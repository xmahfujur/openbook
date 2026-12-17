from io import BytesIO
from uuid import uuid4

import httpx
import pytest
from conftest import member
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import select

from app import imgbb, media
from app.config import settings
from app.db import Session
from app.models import Asset


@pytest.fixture
def hosted(monkeypatch):
    monkeypatch.setattr(settings, "imgbb_api_key", "mock-only")
    blobs = {}

    def store(url, *, data, files, **kwargs):
        assert url == "https://api.imgbb.com/1/upload"
        assert data["key"] == "mock-only"
        name, blob, mime = files["image"]
        assert mime == "image/webp" and name.endswith(".webp")
        assert "private" not in name
        assert not Image.open(BytesIO(blob)).getexif()
        link = "https://i.ibb.co/test/" + name
        blobs[link] = blob
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "success": True,
                "data": {"url": link, "delete_url": "https://ibb.co/test/private"},
            },
        )

    def stream(method, url, **kwargs):
        assert method == "GET" and not kwargs["follow_redirects"]
        return httpx.Response(
            200, request=httpx.Request("GET", url), content=blobs[url]
        )

    from contextlib import closing

    monkeypatch.setattr(imgbb.httpx, "post", store)
    monkeypatch.setattr(imgbb.httpx, "stream", lambda *a, **k: closing(stream(*a, **k)))
    return blobs


def photo(client):
    data = BytesIO()
    source = Image.new("RGB", (38, 24), "blue")
    exif = Image.Exif()
    exif[270] = "location"
    source.save(data, "JPEG", exif=exif)
    result = client.post("media", files={"file": ("private.jpg", data.getvalue())})
    assert result.is_success, result.text
    assert set(result.json()) == {"id"}
    return result.json()["id"]


def test_profile_update_posts_and_privacy(hosted):
    owner, viewer = member("anna"), member("bella")
    one, two, cover = photo(owner), photo(owner), photo(owner)
    path = "profile/photos/avatar"
    for _ in range(2):
        assert owner.put(path, json={"image": one, "audience": "public"}).is_success
    posts = owner.get("feed").json()["items"]
    assert len(posts) == 1 and posts[0]["photo_kind"] == "avatar"
    first = posts[0]["id"]
    assert viewer.get("feed?photo=" + one).json()["items"][0]["id"] == first
    assert viewer.post(f"posts/{first}/comments", json={"body": "Nice!"}).is_success
    assert viewer.put(f"posts/{first}/reaction/like").is_success
    assert owner.put(path, json={"image": two, "audience": "private"}).is_success
    assert viewer.get("feed?photo=" + two).json()["items"] == []
    assert owner.delete("posts/" + first).is_success
    assert owner.get("me").json()["person"]["avatar"] == two
    assert owner.put(
        "profile/photos/cover", json={"image": cover, "audience": "public"}
    ).is_success
    post = viewer.get("feed?photo=" + cover).json()["items"][0]
    assert post["photo_kind"] == "cover"
    assert (
        owner.patch(
            "posts/" + post["id"],
            json={"images": [cover], "audience": "public", "body": ""},
        ).status_code
        == 422
    )
    assert owner.patch(
        "posts/" + post["id"], json={"audience": "public", "body": "Hello"}
    ).is_success
    rules = owner.get("me").json()["privacy"]
    assert owner.put("settings", json={**rules, "visibility": "private"}).is_success
    assert viewer.get("feed?photo=" + cover).json()["items"] == []
    assert viewer.get("media/" + cover).status_code == 404
    assert owner.delete("posts/" + post["id"]).is_success
    assert owner.get("me").json()["details"]["cover"] is None
    assert owner.put(path, json={"image": None}).is_success
    assert owner.get("feed?photo=" + two).json()["items"][0]["images"] == [two]


def test_profile_and_remote_fetch(hosted):
    a, b = member("ana"), member("ben")
    assert a.get("me").json()["imgbb"]
    avatar, cover = photo(a), photo(a)
    assert b.get("media/" + avatar).status_code == 404
    assert b.put("profile/photos/avatar", json={"image": avatar}).status_code == 404
    for kind, aid in (("avatar", avatar), ("cover", cover)):
        assert a.put(
            "profile/photos/" + kind, json={"image": aid, "audience": "friends"}
        ).is_success
        with Session() as db:
            row = db.scalar(select(Asset).where(Asset.id == aid))
            media.images.discard(row.object_key)
            assert b.get("media/" + aid).content == hosted[row.provider_url]
    profile = b.get("profile/ana")
    assert "ibb.co" not in profile.text
    assert (
        profile.json()["person"]["avatar"] == avatar
        and profile.json()["cover"] == cover
    )
    assert a.put("profile/photos/avatar", json={"image": None}).is_success
    assert b.get("media/" + avatar).status_code == 404
    assert b.get("media/" + cover).is_success


def test_individual_likes_shared_comments_and_reordering(hosted):
    a, b = member("ana"), member("ben")
    first, second, unused = [photo(a) for _ in range(3)]
    data = {"images": [first, second], "body": "", "audience": "public"}
    pid = a.post("posts", json=data).json()["id"]
    path = f"posts/{pid}"

    def like(asset, state="true"):
        return b.put(f"{path}/photos/{asset}/like?liked={state}")

    def post(client):
        return client.get("feed?item=" + pid).json()["items"][0]

    assert like(unused).status_code == 404
    assert like(first).is_success and like(first).is_success
    assert post(b)["photo_likes"] == {first: {"count": 1, "liked": True}}
    assert post(a)["photo_likes"][first]["liked"] is False
    assert like(second).is_success and like(first, "false").is_success
    assert b.post(path + "/comments", json={"body": "Both are great!"}).is_success
    assert a.patch(path, json={**data, "images": [second, first]}).is_success
    current = post(b)
    assert current["photo_likes"] == {second: {"count": 1, "liked": True}}
    assert current["comments"] == 1 and current["counts"] == {}
    assert a.patch(
        path, json={**data, "images": [first], "audience": "private"}
    ).is_success
    assert like(first).status_code == 404
    assert post(a)["photo_likes"] == {}


def test_photo_audiences_and_edits(hosted):
    a, b = member("ana"), member("ben")
    aid, bid = [x.get("me").json()["person"]["id"] for x in (a, b)]
    one, two, reply, dm = [photo(a) for _ in range(4)]
    post = {"body": "", "audience": "public", "images": [one, two]}
    pid = a.post("posts", json=post).json()["id"]
    path = "posts/" + pid
    post["images"] = [two, one]
    assert a.patch(path, json=post).is_success
    assert a.post("posts", json={"body": "Only text", "audience": "public"}).is_success
    gallery = b.get("feed?author=" + aid + "&photos=true").json()["items"]
    assert [p["images"] for p in gallery] == [[two, one]]
    assert b.get("feed?kind=public").json()["items"][1]["images"] == [two, one]
    assert a.patch(path, json={**post, "images": []}).status_code == 422
    assert b.get("media/" + one).is_success
    payload = {"body": "Photo", "image": reply}
    assert b.post(path + "/comments", json=payload).status_code == 404
    assert a.post(path + "/comments", json=payload).is_success
    assert b.get(path + "/comments").json()[0]["image"] == reply
    assert b.get("media/" + reply).is_success
    assert a.patch(
        path, json={**post, "audience": "private", "images": [two]}
    ).is_success
    assert b.get("media/" + reply).status_code == 404
    assert b.get("media/" + one).status_code == 404
    assert a.post("connections/" + bid + "/request").is_success
    assert b.post("connections/" + aid + "/accept").is_success
    payload["image"] = dm
    assert b.post("messages/" + aid, json=payload).status_code == 404
    assert a.post("messages/" + bid, json=payload).is_success
    assert b.get("messages/" + aid).json()["items"][0]["image"] == dm
    assert b.get("media/" + dm).is_success
    assert a.post("connections/" + bid + "/block").is_success
    assert b.get("media/" + dm).status_code == 404


def test_transient_cdn_timeout(monkeypatch):
    attempts = []

    def flaky(url, maximum):
        attempts.append(url)
        if len(attempts) == 1:
            raise httpx.ConnectTimeout("temporary")
        return b"photo"

    monkeypatch.setattr(imgbb, "download", flaky)
    assert imgbb.fetch("https://i.ibb.co/test/image.webp", 100) == b"photo"
    assert len(attempts) == 2


def test_provider_error_and_link_validation(monkeypatch):
    monkeypatch.setattr(settings, "imgbb_api_key", uuid4().hex)
    monkeypatch.setattr(
        imgbb.httpx,
        "post",
        lambda *a, **kw: httpx.Response(
            400, request=httpx.Request("POST", a[0]), text=settings.imgbb_api_key
        ),
    )
    with pytest.raises(HTTPException) as error:
        imgbb.store("test.webp", b"test")
    assert error.value.status_code == 502
    assert settings.imgbb_api_key not in error.value.detail
    for addr in (
        "http://i.ibb.co/file",
        "https://i.ibb.co@other.example/file",
        "https://localhost/file",
    ):
        with pytest.raises(HTTPException):
            imgbb.fetch(addr, 100)


def test_photo_explore_and_search(hosted):
    a, b = member("alice"), member("bobby")
    one, two, hidden = photo(a), photo(a), photo(a)
    pid = a.post(
        "posts",
        json={"images": [one, two], "body": "#Travel to Dhaka", "audience": "public"},
    ).json()["id"]
    a.post(
        "posts", json={"images": [hidden], "body": "Secret", "audience": "friends"}
    ).raise_for_status()
    expected = [{"id": pid, "image": one, "username": "alice", "multiple": True}]
    assert b.get("search/photos").json() == expected
    assert b.get("search/photos", params={"q": "#travel"}).json() == expected
    assert b.get("search/photos?q=@ALICE").json() == expected
    assert b.get("search/photos?q=secret").json() == []
    assert b.get("people/discover?q=test%20person").json()[0]["username"] == "alice"
    assert b.get("people/discover?q=@Alice").json()[0]["username"] == "alice"
    assert not b.get("people/discover?q=%25").json()
    assert b.get(f"media/{one}?preview=true").content.startswith(b"RIFF")
    assert b.get(f"media/{hidden}?preview=true").status_code == 404
    assert b.post(
        "connections/" + a.get("me").json()["person"]["id"] + "/block"
    ).is_success
    assert not b.get("search/photos").json()
    assert not b.get("people/discover?q=alice").json()
    assert b.get(f"media/{one}?preview=true").status_code == 404
