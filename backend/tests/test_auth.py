import pytest
from conftest import PASSWORD, Client, extract, form, login, member
from sqlalchemy import update

from app.db import Session
from app.models import Verification
from app.security import now


@pytest.mark.parametrize(
    "field,value",
    [
        ("birthday", "2024-01-01"),
        ("birthday", "2020-02-31"),
        ("mobile", "123"),
        ("password", "weak"),
        ("terms", False),
        ("role", "admin"),
        ("first_name", " "),
    ],
)
def test_invalid(field, value):
    r = Client().post("auth/register", json={**form("ana"), field: value})
    assert r.status_code == 422 and PASSWORD not in r.text


def test_signup():
    c = Client()
    link = extract(c.post("auth/register", json=form("ana")))
    for patch in [dict(email="ANA@example.ORG"), dict(username="ana")]:
        assert c.post("auth/register", json={**form("ben"), **patch}).status_code == 409
    assert login(c, "ana").status_code == 403
    assert c.post("auth/verify", json=link).is_success
    assert c.post("auth/verify", json=link).status_code == 400
    assert login(c, "ana", "wrong").status_code == 401
    assert login(c, "ANA@EXAMPLE.org").is_success
    assert len(c.get("auth/sessions").json()) == 1
    assert c.post("auth/logout").is_success
    assert c.get("auth/sessions").status_code == 401


def test_expired():
    c = Client()
    link = extract(c.post("auth/register", json=form("ana")))
    with Session.begin() as db:
        db.execute(update(Verification).values(expires=now()))
    assert c.post("auth/verify", json=link).status_code == 400


def test_recover():
    c = member("ana")
    link = extract(c.post("auth/forgot", json={"email": "ana@example.org"}))
    data = {**link, "password": PASSWORD + "X"}
    assert c.post("auth/reset", json=data).is_success
    assert c.post("auth/reset", json=data).status_code == 400
    assert c.get("auth/sessions").status_code == 401
    assert login(c, "ana").status_code == 401
    assert login(c, "ana", data["password"]).is_success


def test_guard():
    c = Client()
    for headers in [{"origin": "https://evil.example"}, {"x-csrf-token": "invalid"}]:
        assert (
            c.post("auth/register", json=form("ana"), headers=headers).status_code
            == 403
        )


def test_rate():
    c = Client()
    for i in range(10):
        assert login(c, "ana").status_code == 401
    assert login(c, "ana").status_code == 429
