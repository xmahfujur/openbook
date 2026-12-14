import socket
import threading
import time

import httpx
import pytest
import uvicorn
from conftest import Client, member
from starlette.websockets import WebSocketDisconnect
from websockets.sync.client import connect

from app.config import settings
from app.main import app
from app.security import COOKIE


@pytest.fixture
def friends():
    a, b = member("ana"), member("ben")
    aid, bid = [c.get("me").json()["person"]["id"] for c in (a, b)]
    assert a.post(f"connections/{bid}/request").is_success
    assert a.post(f"messages/{bid}", json={"body": "pending"}).status_code == 404
    assert b.post(f"connections/{aid}/accept").is_success
    return a, b, aid, bid


@pytest.mark.parametrize("action", ["remove", "block"])
def test_private_history(friends, action, monkeypatch):
    a, b, aid, bid = friends
    path = f"messages/{bid}"
    assert a.get("messages").json()[0]["preview"] is None
    assert a.post(f"messages/{aid}", json={"body": "self"}).status_code == 404
    for body in ("   ", "x" * 2001, "bad\x00"):
        assert a.post(path, json={"body": body}).status_code == 422
    monkeypatch.setattr("app.messages.PAGE", 2)
    for text in ("one", "two", "three"):
        response = a.post(path, json={"body": text})
        assert response.status_code == 201, response.text
    page = b.get(f"messages/{aid}").json()
    assert [m["body"] for m in page["items"]] == ["two", "three"]
    earlier = b.get(f"messages/{aid}?before={page['before']}").json()
    assert [m["body"] for m in earlier["items"]] == ["one"]
    assert earlier["before"] is None
    assert b.get("messages").json()[0]["unread"] == 3
    assert b.get("messages/unread").json() == 3
    assert a.get("messages").json()[0]["unread"] == 0
    receipt = {"through": page["items"][0]["id"]}
    assert b.post(f"messages/{aid}/read", json=receipt).json()["read"] == 2
    assert b.get("messages").json()[0]["unread"] == 1
    items = a.get(path).json()["items"]
    assert items[0]["read_at"] and not items[1]["read_at"]
    c = member("cam")
    cid = c.get("me").json()["person"]["id"]
    assert c.get(path).status_code == 404
    assert c.post(f"connections/{aid}/request").is_success
    assert a.post(f"connections/{cid}/accept").is_success
    assert c.get(f"messages/{aid}").json()["items"] == []
    assert c.get(f"messages/{aid}?before={page['before']}").status_code == 404
    assert c.post(f"messages/{aid}/read", json=receipt).status_code == 404
    assert b.post(f"connections/{aid}/{action}").is_success
    assert a.get(path).status_code == b.get(f"messages/{aid}").status_code == 404
    assert a.post(path, json={"body": "no"}).status_code == 404
    assert b.post(f"messages/{aid}/read", json=receipt).status_code == 404
    assert b.get("messages").json() == []
    assert b.get("messages/unread").json() == 0
    assert [t["friend"]["id"] for t in a.get("messages").json()] == [cid]


def test_socket_requires_session_and_origin():
    for client, origin in [
        (Client(), settings.frontend_origin),
        (member("ana"), "https://other.example"),
    ]:
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect(
                "ws://localhost/api/v1/messages/ws", headers={"origin": origin}
            ),
        ):
            pytest.fail("Unauthorized connection")


@pytest.fixture
def server():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        service = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = threading.Thread(
            target=service.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            for _ in range(200):
                if service.started:
                    break
                time.sleep(0.025)
            assert service.started
            yield f"127.0.0.1:{sock.getsockname()[1]}/api/v1"
        finally:
            service.should_exit = True
            thread.join(5)


def test_live_delivery_and_receipt(friends, server):
    a, b, aid, bid = friends

    def live(client):
        return connect(
            f"ws://{server}/messages/ws",
            origin=settings.frontend_origin,
            additional_headers={"Cookie": f"{COOKIE}={client.cookies[COOKIE]}"},
        )

    def post(client, path, body):
        csrf = client.get("auth/bootstrap").json()["csrf"]
        response = httpx.post(
            f"http://{server}/{path}",
            cookies={COOKIE: client.cookies[COOKIE]},
            headers={"Origin": settings.frontend_origin, "X-CSRF-Token": csrf},
            json=body,
        )
        assert response.is_success, response.text
        return response.json()

    with live(a) as sender, live(b) as recipient:
        message = post(a, f"messages/{bid}", {"body": "Hello!"})
        assert recipient.recv(timeout=3) == sender.recv(timeout=3) == "messages"
        (received,) = b.get(f"messages/{aid}").json()["items"]
        assert received["id"] == message["id"]
        assert received["source"] == aid and received["body"] == "Hello!"
        post(b, f"messages/{aid}/read", {"through": message["id"]})
        assert sender.recv(timeout=3) == "messages"
        assert a.get(f"messages/{bid}").json()["items"][0]["read_at"]
