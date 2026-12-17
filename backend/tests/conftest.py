import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.config import settings
from app.db import engine
from app.main import app

if (
    settings.app_env != "test"
    or not engine.url.database.endswith("_test")
    or not os.getenv("DATABASE_URL")
):
    raise RuntimeError(
        "Explicitly set APP_ENV=test and DATABASE_URL to a disposable *_test database"
    )


@pytest.fixture(autouse=True)
def empty(monkeypatch):
    monkeypatch.setattr(settings, "email_provider_api_key", "")
    monkeypatch.setattr(settings, "media_storage_bucket", "")
    monkeypatch.setattr(settings, "cloudinary_url", "")
    monkeypatch.setattr(settings, "imgbb_api_key", "")
    with engine.begin() as c:
        c.execute(
            text(
                "TRUNCATE users, audit_logs, outbox_events, moderation_actions CASCADE"
            )
        )


class Client(TestClient):
    def __init__(self):
        super().__init__(
            app,
            base_url="http://localhost/api/v1/",
            headers={"origin": settings.frontend_origin},
            client=("127.0.0.1", 3000),
        )

    def request(self, method, url, **kw):
        if method != "GET":
            self.headers["x-csrf-token"] = self.get("auth/bootstrap").json()["csrf"]
        return super().request(method, url, **kw)


PASSWORD = "TestExample!123"


def form(name):
    return dict(
        first_name="Test",
        last_name="Person",
        birthday="1997-04-05",
        terms=True,
        email=name + "@example.org",
        username=name,
        password=PASSWORD,
    )


def extract(response):
    assert response.is_success, response.text
    return {"token": response.json()["preview"].split("=")[-1]}


def login(client, name, password=PASSWORD):
    return client.post("auth/login", json={"identifier": name, "password": password})


def member(name):
    client = Client()
    link = extract(client.post("auth/register", json=form(name)))
    assert client.post("auth/verify", json=link).is_success
    assert login(client, name).is_success
    return client
