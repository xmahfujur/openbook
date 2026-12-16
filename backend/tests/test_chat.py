from datetime import timedelta
from uuid import uuid4
import pytest
from conftest import member
from app.db import Session
from app.models import Letter
from app.security import now
from sqlalchemy import update


def uid(c):
    return c.get("me").json()["person"]["id"]


def connect(a, b):
    assert a.post("connections/" + uid(b) + "/request").is_success
    assert b.post("connections/" + uid(a) + "/accept").is_success


@pytest.fixture
def users():
    clients = [member(n) for n in ["sami", "faira", "maya"]]
    for i, c in enumerate(clients):
        key = chr(65 + i) * 43 + "="
        assert c.put("chat/identity", json={"public": key}).json()["public"] == key
        assert (
            c.put("chat/identity", json={"public": "G" * 43 + "="}).json()["public"]
            == key
        )
    return clients


def letter(room):
    return {
        "id": str(uuid4()),
        "envelope": {
            "keys": {p["id"]: "D" * 96 for p in room["users"]},
            "recipients": {p["id"]: p["public"] for p in room["users"]},
            "cipher": "G" * 70,
        },
        "attachment": "X" * 80,
    }


def test_requests_and_revocation(users):
    a, b, c = users
    path = "chat/direct/" + uid(b)
    assert not a.post(path).is_success
    room = a.post(path + "?request=true").json()
    assert room["state"] == "pending"
    assert b.get("messages/unread").json() == 1
    r = "chat/" + room["id"]
    packet = letter(room)
    assert not a.post(r + "/letters", json=packet).is_success
    assert not a.post(r + "/signal", json={"kind": "typing"}).is_success
    assert not a.put(r + "/decision/accept").is_success
    assert not c.put(r + "/decision/accept").is_success
    assert b.put(r + "/decision/accept").is_success
    assert a.post(r + "/letters", json=packet).status_code == 201
    assert b.get("messages/unread").json() == 1
    assert b.post(r + "/signal", json={"kind": "typing"}).is_success
    assert b.put(r + "/read/" + packet["id"]).is_success
    assert b.get("messages/unread").json() == 0
    assert b.post("connections/" + uid(a) + "/block").is_success
    assert a.get("chat/rooms").json() == []
    assert not a.get(r + "/letters").is_success
    assert not b.get(r + "/file/" + packet["id"]).is_success


def test_group_threads(users):
    a, b, c = users
    data = {"title": "Weekend", "members": [uid(b), uid(c)]}
    connect(a, b)
    assert not a.post("chat/groups", json=data).is_success
    connect(a, c)
    rid = a.post("chat/groups", json=data).json()["id"]
    r = "chat/" + rid
    room = b.get("chat/rooms").json()[0]
    packet = letter(room)
    path = r + "/letters/" + packet["id"]
    assert a.post(r + "/letters", json=packet).status_code == 201
    assert not b.patch(path, json=packet["envelope"]).is_success
    assert not b.delete(path).is_success
    assert b.put(path + "/react/love").is_success
    assert b.get(r + "/file/" + packet["id"]).json() == packet["attachment"]
    assert a.patch(path, json=packet["envelope"]).is_success
    reply = letter(room)
    reply["reply"] = packet["id"]
    assert b.post(r + "/letters", json=reply).is_success
    rows = c.get(r + "/letters").json()["items"]
    assert rows[0]["edited"] and rows[0]["reactions"][uid(b)] == "love"
    assert rows[1]["reply"] == packet["id"]
    assert c.put(r + "/decision/leave").is_success
    assert not c.get(r + "/letters").is_success
    assert not c.get(r + "/file/" + packet["id"]).is_success
    assert b.post(r + "/letters", json=letter(room)).status_code == 409
    assert a.delete(path).is_success
    assert b.get(r + "/letters").json()["items"][0]["reply"] is None


def test_expiry_and_pins(users):
    a, b, c = users
    connect(a, b)
    assert (
        a.post("messages/" + uid(b), json={"body": "no plaintext"}).status_code == 409
    )
    room = a.post("chat/direct/" + uid(b)).json()
    r = "chat/" + room["id"]
    assert a.put(
        r + "/settings",
        json=dict(theme="jade", wallpaper="waves", pinned=True, lifetime=60),
    ).is_success
    assert a.get("chat/rooms").json()[0]["pinned"]
    assert not b.get("chat/rooms").json()[0]["pinned"]
    packet = letter(room)
    assert a.post(r + "/letters", json=packet).status_code == 201
    assert not c.get(r + "/file/" + packet["id"]).is_success
    assert b.get(r + "/letters").json()["items"][0]["expires"]
    with Session.begin() as db:
        db.execute(update(Letter).values(expires=now() - timedelta(seconds=1)))
    assert not b.get(r + "/letters").json()["items"]
    assert not a.get(r + "/file/" + packet["id"]).is_success
    assert b.get("messages/unread").json() == 0
    assert b.post("connections/" + uid(a) + "/remove").is_success
    assert not a.get(r + "/letters").is_success
    assert not a.post("chat/direct/" + uid(b) + "?request=true").is_success
