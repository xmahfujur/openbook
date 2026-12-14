import base64

import requests
from conftest import member

from app import push


def test_alerts(monkeypatch):
    a, b = member("ana"), member("ben")
    aid, bid = [c.get("me").json()["person"]["id"] for c in (a, b)]
    calls = []
    status = 201

    def send(self, url, **kwargs):
        calls.append(kwargs)
        response = requests.Response()
        response.status_code = status
        response._content = b""
        return response

    monkeypatch.setattr(push.PushSession, "post", send)
    keys = {
        "auth": base64.urlsafe_b64encode(b"0123456789abcdef").decode().rstrip("="),
        "p256dh": b.get("push").json()["publicKey"],
    }
    assert (
        b.put(
            "push", json={"endpoint": "https://other.example/send", "keys": keys}
        ).status_code
        == 422
    )
    sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/test", "keys": keys}
    assert b.put("push", json=sub).is_success
    assert b.get("push").json()["device"]
    assert a.post(f"connections/{bid}/request").is_success
    assert b.get("notifications/unread").json() == 1
    assert len(calls) == 1 and calls[0]["data"] != b"activity"
    assert b.post("notifications/read").is_success
    assert b.get("notifications/unread").json() == 0
    assert b.post(f"connections/{aid}/accept").is_success
    assert a.post(f"messages/{bid}", json={"body": "Private content"}).is_success
    assert len(calls) == 2 and b"Private content" not in calls[-1]["data"]
    status = 410
    push.deliver(bid, "message")
    assert not b.get("push").json()["device"]
    assert b.put("push", json=sub).is_success
    assert b.delete("push").is_success
    assert not b.get("push").json()["device"]
    assert b.put("push", json=sub).is_success
    assert b.post("auth/logout").is_success
    push.deliver(bid, "message")
    assert len(calls) == 3
    assert a.post("push/test").status_code == 502
    status = 201
    assert a.put("push", json=sub).is_success
    assert a.post("push/test").json() == {"accepted": True}
