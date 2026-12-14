from io import BytesIO

from conftest import PASSWORD, Client, extract, form, login, member
from PIL import Image
from sqlalchemy import select, update

from app import media, providers
from app.config import settings
from app.db import Session
from app.models import Credential, LoginSession
from app.security import COOKIE, now


class Bucket:
    def __init__(self):
        self.objects = {}

    def put_object(self, Key, Body, **kw):
        self.objects[Key] = Body

    def get_object(self, Key, **kw):
        return {"Body": BytesIO(self.objects[Key])}


def test_storage_visibility(monkeypatch):
    bucket = Bucket()
    monkeypatch.setattr(media, "storage", lambda: bucket)
    a, b = member("ana"), member("ben")
    assert (
        a.post("media", files={"file": ("fake.png", b"this is text")}).status_code
        == 422
    )
    image = BytesIO()
    Image.new("RGB", (24, 24)).save(image, "PNG")
    ids = [
        a.post("media", files={"file": ("img.png", image.getvalue())}).json()["id"]
        for i in range(2)
    ]
    payload = {"images": ids, "body": "", "audience": "private"}
    assert b.post("posts", json=payload).status_code == 400
    pid = a.post("posts", json=payload).json()["id"]
    assert a.get("feed").json()["items"][0]["images"] == ids
    path = "media/" + ids[0]
    assert b.get(path).status_code == 404
    assert a.patch("posts/" + pid, json={"body": "", "audience": "public"}).is_success
    assert b.get(path).headers["content-type"] == "image/webp"
    a.delete("posts/" + pid)
    assert b.get(path).status_code == 404


def test_mail_provider_failure(monkeypatch):
    monkeypatch.setattr(settings, "email_from", "example@example.org")
    monkeypatch.setattr(settings, "email_provider_api_key", "test-only")

    def unavailable(url, **kwargs):
        assert url.startswith("https://") and "/verify#token=" in kwargs["json"]["text"]
        raise providers.httpx.ConnectError("offline")

    monkeypatch.setattr(providers.httpx, "post", unavailable)
    response = Client().post("auth/register", json=form("testmail")).json()
    assert response["preview"] is None and "failed" in response["message"]


def test_production_cookie_and_no_preview(monkeypatch):
    from fastapi import Response

    from app.auth import delivery
    from app.security import cookie

    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "cross_site", True)
    res = Response()
    cookie(res, "__Host-openbook", "test")
    assert all(
        x in res.headers["set-cookie"].lower()
        for x in ["samesite=none", "partitioned", "secure", "httponly"]
    )
    result = delivery("ana@example.org", "secret")
    assert result.preview is None and "unavailable" in result.message


def test_sessions_and_email_change():
    c = member("ana")
    other = Client()
    assert login(other, "ana").is_success
    sessions = c.get("auth/sessions").json()
    sid = next(s["id"] for s in sessions if not s["current"])
    assert c.delete("auth/sessions/" + sid).is_success
    assert other.get("me").status_code == 401
    with Session() as db:
        assert db.scalar(select(LoginSession.digest)) != c.cookies[COOKIE]
        assert db.scalar(select(Credential.password_hash)).startswith("$argon2id$")
    link = extract(
        c.post("auth/email", json=dict(password=PASSWORD, email="new@example.org"))
    )
    assert c.get("me").json()["email"] == "ana@example.org"
    assert c.post("auth/verify", json=link).is_success
    assert c.get("me").status_code == 401
    assert login(c, "new@example.org").is_success
    assert c.post(
        "auth/password", json={"current": PASSWORD, "password": PASSWORD + "X"}
    ).is_success
    assert c.get("me").status_code == 401
    assert login(c, "ana", PASSWORD + "X").is_success
    with Session.begin() as db:
        db.execute(update(LoginSession).values(expires=now()))
    assert c.get("me").status_code == 401


def test_reactivation():
    c = member("ana")
    assert c.post("auth/account/deactivate", json={"password": PASSWORD}).is_success
    assert login(c, "ana").status_code == 409
    assert c.post(
        "auth/login", json=dict(identifier="ana", password=PASSWORD, reactivate=True)
    ).is_success
