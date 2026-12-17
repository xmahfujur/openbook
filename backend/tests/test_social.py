import pytest
from conftest import PASSWORD, login, member

from app.admin import bootstrap
from app.config import settings


def who(c):
    return c.get("me").json()["person"]["id"]


def action(c, user, verb):
    return c.post(f"connections/{user}/{verb}")


def create(c, audience="friends", **kw):
    r = c.post("posts", json=dict(body="A post", audience=audience, **kw))
    assert r.is_success, r.text
    return r.json()["id"]


def feed(c, q=""):
    r = c.get("feed" + q)
    assert r.is_success, r.text
    return [p["id"] for p in r.json()["items"]]


@pytest.fixture
def pair():
    return member("ana"), member("ben")


def test_post_controls(pair):
    a, b = pair
    pid = create(a, "public", comment_scope="friends", ai_label=True)
    path = f"posts/{pid}/comments"
    post = b.get("feed?item=" + pid).json()["items"][0]
    assert post["ai_label"] and not post["can_comment"]
    assert b.post(path, json={"body": "test"}).status_code == 403
    assert a.post(path, json={"body": "test"}).is_success
    assert action(a, who(b), "request").is_success
    assert action(b, who(a), "accept").is_success
    assert b.get("feed?item=" + pid).json()["items"][0]["can_comment"]
    assert b.post(path, json={"body": "test"}).is_success
    off = create(a, "public", comment_scope="off")
    assert a.post(f"posts/{off}/comments", json={"body": "test"}).status_code == 403


def test_scheduled_visibility_and_cancellation(pair):
    from datetime import timedelta

    from sqlalchemy import text

    from app.db import engine
    from app.security import now

    a, b = pair
    due = (now() + timedelta(days=2)).isoformat()
    pid = create(a, "public", publish_at=due)
    assert not feed(a) and not feed(b, "?kind=public")
    assert a.get("posts/scheduled").json()[0]["id"] == pid
    assert not b.get("posts/scheduled").json()
    assert b.delete("posts/scheduled/" + pid).status_code == 404
    assert b.get("feed?item=" + pid).status_code == 404
    assert b.post(f"posts/{pid}/comments", json={"body": "test"}).status_code == 404
    cancelled = create(a, "public", publish_at=due)
    assert a.delete("posts/scheduled/" + cancelled).is_success
    with engine.begin() as db:
        db.execute(text("UPDATE posts SET created_at = now() - interval '1 minute'"))
    assert a.delete("posts/scheduled/" + pid).status_code == 404
    assert feed(b, "?kind=public") == [pid]
    assert not a.get("posts/scheduled").json()
    assert (
        a.post(
            "posts",
            json={
                "body": "later",
                "audience": "public",
                "publish_at": "2020-01-01T00:00:00Z",
            },
        ).status_code
        == 422
    )


def test_friendship(pair):
    a, b = pair
    aid, bid = who(a), who(b)
    assert action(a, aid, "request").status_code == 400
    assert action(a, bid, "request").is_success
    assert action(b, aid, "request").status_code == 409
    assert action(a, bid, "accept").status_code == 404
    assert b.get("people/received").json()[0]["id"] == aid
    assert action(b, aid, "accept").is_success
    assert a.get("people/friends").json()[0]["id"] == bid
    assert b.get("people/friends").json()[0]["id"] == aid
    assert a.get("notifications").json()[0]["read"] == False
    assert a.post("notifications/read").is_success
    assert a.get("notifications").json()[0]["read"] == True
    assert action(b, aid, "block").is_success
    assert a.get("people/friends").json() == []
    assert action(a, bid, "request").status_code == 404
    assert a.get("profile/ben").status_code == 404
    assert action(b, aid, "unblock").is_success


def test_profile(pair):
    a, b = pair
    r = a.put(
        "profile",
        json=dict(first_name="New", last_name="Name", username="ana", bio="Example"),
    )
    assert r.is_success
    profile = b.get("profile/ana").json()
    assert (
        profile["bio"] == "Example"
        and "birthday" not in profile
        and "email" not in profile
    )
    rules = a.get("me").json()["privacy"]
    assert a.put(
        "settings",
        json={
            **rules,
            "visibility": "private",
            "requests": "private",
            "discoverable": False,
        },
    ).is_success
    assert "bio" not in b.get("profile/ana").json()
    assert not b.get("people/discover?q=ana").json()
    assert action(b, who(a), "request").status_code == 403


def test_visibility(pair):
    a, b = pair
    aid, bid = who(a), who(b)
    public = create(a, "public")
    friends = create(a)
    private = create(a, "private")
    assert feed(b) == [public] and feed(b, "?kind=public") == [public]
    assert (
        b.post("posts/" + private + "/comments", json={"body": "test"}).status_code
        == 404
    )
    assert b.put("posts/" + friends + "/reaction/like").status_code == 404
    assert action(b, aid, "follow").is_success and feed(b) == [public]
    action(a, bid, "request")
    action(b, aid, "accept")
    assert feed(b) == [friends, public]
    shared = create(b, "public", original=friends)
    assert feed(b)[0] == shared
    assert b.delete("posts/" + public).status_code == 404
    assert a.patch(
        "posts/" + friends, json={"audience": "private", "body": "updated"}
    ).is_success
    assert feed(b) == [public]
    assert private in feed(a)
    action(b, aid, "block")
    assert feed(b, "?kind=public") == []


def test_comments(pair):
    a, b = pair
    p = create(a, "public")
    path = "posts/" + p
    for kind in ["like", "love", "love"]:
        assert b.put(path + "/reaction/" + kind).is_success
    assert a.get("feed").json()["items"][0]["counts"] == {"love": 1}
    cid = b.post(path + "/comments", json={"body": "hello"}).json()["id"]
    assert a.post(path + "/comments", json={"body": "hi", "parent": cid}).is_success
    assert len(b.get(path + "/comments").json()) == 2
    assert a.delete("comments/" + cid).status_code == 404
    assert b.delete("comments/" + cid).is_success
    assert b.put(path + "/reaction/none").is_success
    assert b.post(path + "/save").is_success
    assert feed(b, "?kind=saved") == [p]


def test_moderation(pair, monkeypatch):
    a, b = pair
    assert a.get("admin").status_code == 403
    bid = who(b)
    p = create(b, "public")
    assert a.post("reports/post/" + p, json={"reason": "Spam"}).is_success
    monkeypatch.setattr(settings, "admin_email", "ana@example.org")
    bootstrap()
    login(a, "ana")
    report = a.get("admin").json()["reports"][0]
    assert a.post("admin/remove/" + report["id"]).is_success
    assert feed(b) == []
    assert a.post("admin/suspend/" + bid).is_success
    assert b.get("me").status_code == 401
    assert a.post("admin/restore/" + bid).is_success
    assert login(b, "ben").is_success


def test_paging():
    a = member("ana")
    for i in range(11):
        create(a)
    page = a.get("feed").json()
    last = a.get("feed", params={"cursor": page["cursor"]}).json()
    assert len(last["items"]) == 1 and not last["cursor"]
    assert last["items"][0]["id"] not in feed(a)
    assert a.post("media", files={"file": ("image.png", b"abcd")}).status_code == 503
    assert a.post("auth/account/delete", json={"password": PASSWORD}).is_success
    assert login(a, "ana").status_code == 401
