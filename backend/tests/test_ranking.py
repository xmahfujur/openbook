from datetime import timedelta
from uuid import UUID

import pytest
from conftest import member

from app.db import Session
from app.interests import features
from app.models import Asset, Attachment, Post, Saved
from app.security import now


def who(c):
    return c.get("me").json()["person"]["id"]


def publish(c, text, audience="public"):
    response = c.post("posts", json={"body": text, "audience": audience})
    assert response.is_success, response.text
    return response.json()["id"]


def page(c, kind="public", **params):
    r = c.get("feed", params={"kind": kind, **params})
    assert r.is_success, r.text
    return r.json()


def ids(c, kind="public", **params):
    return [p["id"] for p in page(c, kind, **params)["items"]]


def pick(c, *topics):
    assert c.put("feed/preferences", json={"topics": topics}).is_success


def friend(a, b):
    assert a.post(f"connections/{who(b)}/request").is_success
    assert b.post(f"connections/{who(a)}/accept").is_success


def test_tokens():
    assert features("#Cricket #cricket ক্রিকেট", False).topics == {"Sports"}
    assert features("রান্না রেসিপি", False).topics == {"Food"}
    assert features("#Monsoon #monsoon #Monsoon", False).words == {"monsoon"}


def test_two_readers_and_visibility():
    a, b, creator, other = [member(name) for name in ("ana", "ben", "cam", "dan")]
    friend(a, creator)
    friend(b, creator)
    assert a.post(f"connections/{who(other)}/follow").is_success
    cricket = publish(creator, "ক্রিকেট খেলা")
    cake = publish(creator, "Cake recipe")
    music = publish(other, "Guitar concert")
    private = publish(creator, "cricket", "private")
    pick(a, "Sports")
    pick(b, "Food")
    assert ids(a)[0] == cricket and ids(b)[0] == cake
    assert ids(a, "home")[0] == cricket and ids(b, "home")[0] == cake
    assert ids(a, "friends") == [cricket, cake]
    assert ids(a, "public", order="latest") == [music, cake, cricket]
    assert ids(a, author=who(creator)) == [cake, cricket]
    assert private not in ids(a)
    assert (
        a.put(f"posts/{private}/feedback", json={"choice": "more"}).status_code == 404
    )
    assert a.put("feed/preferences", json={"topics": ["invented"]}).status_code == 422
    assert b.get("feed/preferences").json()["topics"] == ["Food"]
    friends_only = publish(creator, "cooking", "friends")
    assert friends_only in ids(a, "friends") and friends_only not in ids(a)
    assert b.post(f"connections/{who(creator)}/block").is_success
    assert ids(b) == [music] and not ids(b, "friends")


@pytest.mark.parametrize("signal", ["save", "like", "comment", "share", "more"])
def test_learning_across_authors_and_languages(signal):
    reader, creator, other = member("ana"), member("ben"), member("cam")
    source = publish(creator, "Cricket")
    match = publish(other, "ফুটবল")
    newest = publish(other, "Coding")
    assert ids(reader)[0] == newest
    url = "posts/" + source
    if signal == "save":
        response = reader.post(url + "/save")
    elif signal == "like":
        response = reader.put(url + "/reaction/love")
    elif signal == "comment":
        response = reader.post(url + "/comments", json={"body": "Great!"})
    elif signal == "share":
        response = reader.post(
            "posts", json={"original": source, "body": "", "audience": "friends"}
        )
    else:
        response = reader.put(url + "/feedback", json={"choice": "more"})
    assert response.is_success
    ranked = ids(reader)
    assert ranked.index(match) < ranked.index(newest)
    assert reader.post("feed/reset").is_success
    assert ids(reader)[0] == newest
    if signal == "save":
        assert ids(reader, "saved") == [source]


def test_less_undo_and_reset():
    a, b = member("ana"), member("ben")
    other = publish(b, "Coffee")
    game = publish(b, "#Football")
    source = publish(b, "cricket")
    assert a.put(f"posts/{source}/feedback", json={"choice": "less"}).is_success
    assert ids(a) == [other, game, source]
    assert a.put(f"posts/{source}/feedback", json={"choice": "undo"}).is_success
    assert ids(a)[0] == source
    pick(a, "Food")
    assert ids(a)[0] == other
    assert a.post("feed/reset").is_success
    assert not a.get("feed/preferences").json()["topics"]
    assert ids(a)[0] == source


def test_cursor_is_bound_stable_and_rechecks_access():
    a, b, c = member("ana"), member("ben"), member("cam")
    stamp = now()
    with Session.begin() as db:
        author = UUID(who(b))
        rows = [
            Post(
                body="music" if i % 3 else "technology",
                audience="public",
                author=author,
                created_at=stamp - timedelta(minutes=i),
            )
            for i in range(84)
        ]
        db.add_all(rows)
        db.flush()
        expected = {str(p.id) for p in rows}
    pick(a, "Technology")
    current = page(a)
    received = [p["id"] for p in current["items"]]
    cursor = current["cursor"]
    assert len(cursor) < 1600
    for client, kind, token in [
        (c, "public", cursor),
        (a, "home", cursor),
        (a, "public", cursor + "x"),
    ]:
        assert (
            client.get("feed", params={"kind": kind, "cursor": token}).status_code
            == 400
        )
    revoked = next(str(p.id) for p in rows[:60] if str(p.id) not in received)
    assert b.patch(
        "posts/" + revoked, json={"body": "Hidden", "audience": "private"}
    ).is_success
    expected.remove(revoked)
    publish(b, "newer than the first page")
    pick(a, "Music")
    while cursor:
        current = page(a, cursor=cursor)
        received.extend(p["id"] for p in current["items"])
        cursor = current["cursor"]
        assert len(received) <= 84
    assert len(received) == len(expected) and set(received) == expected


def test_creator_diversity_and_unavailable_history():
    a, b, c = member("ana"), member("ben"), member("cam")
    alternative = publish(c, "Unrelated coffee")
    publish(b, "One small update")
    newest = publish(b, "Another small update")
    assert ids(a)[:2] == [newest, alternative]
    sport = publish(c, "football")
    latest = publish(c, "music")
    source = publish(b, "cricket")
    assert a.post(f"posts/{source}/save").is_success
    assert a.post(f"connections/{who(b)}/block").is_success
    assert ids(a)[:2] == [latest, sport]


def test_format_learning_decay_and_removal():
    reader, creator, other = member("ana"), member("ben"), member("cam")
    source = publish(creator, "Snapshot")
    image = publish(other, "Mountaintop")
    latest = publish(other, "Notebook")
    reader_id = UUID(who(reader))
    with Session.begin() as db:
        for pid, author in [(source, creator), (image, other)]:
            asset = Asset(owner=UUID(who(author)), object_key="test/" + pid)
            db.add(asset)
            db.flush()
            db.add(Attachment(post_id=UUID(pid), asset_id=asset.id, position="0"))
    assert ids(reader)[0] == latest
    assert reader.post("posts/" + source + "/save").is_success
    assert ids(reader)[0] == image
    with Session.begin() as db:
        db.get(Saved, (reader_id, UUID(source))).created_at = now() - timedelta(
            days=121
        )
    assert ids(reader)[0] == latest
    assert reader.post("posts/" + source + "/save").is_success
    assert ids(reader)[0] == latest


def test_hashtag_and_share_inheritance():
    reader, owner, friend_user = member("ana"), member("ben"), member("cam")
    friend(reader, friend_user)
    source = publish(owner, "#origami")
    original = publish(owner, "Origami today")
    shared = friend_user.post(
        "posts", json={"body": "", "audience": "friends", "original": original}
    ).json()["id"]
    latest = publish(friend_user, "unrelated", "friends")
    assert ids(reader, "friends") == [latest, shared]
    assert reader.post("posts/" + source + "/save").is_success
    assert ids(reader, "friends") == [shared, latest]
    assert owner.delete("posts/" + original).is_success
    assert ids(reader, "friends") == [latest]
