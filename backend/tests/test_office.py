from datetime import timedelta

from conftest import PASSWORD, form, login, member

from app.admin import bootstrap
from app.config import settings
from app.db import Session
from app.office import provision
from app.security import now


def owner(monkeypatch):
    a = member("alice")
    monkeypatch.setattr(settings, "admin_email", "alice@example.org")
    bootstrap()
    assert login(a, "alice").is_success
    return a


def grant(a, uid, role):
    return a.put("office/team/" + uid, json={"password": PASSWORD, "role": role})


def test_console_permissions(monkeypatch):
    a = owner(monkeypatch)
    b = member("bobby")
    uid = b.get("me").json()["person"]["id"]
    assert a.get("/office/overview").json()["me"]["role"] == "owner"
    assert b.get("office/overview").status_code == 403
    assert b.get("office/team").status_code == 403
    assert (
        a.put(
            "office/team/" + uid, json={"password": "no", "role": "manager"}
        ).status_code
        == 400
    )
    assert not grant(a, a.get("me").json()["person"]["id"], "publisher").is_success
    assert grant(a, uid, "publisher").is_success
    assert b.get("office/overview").status_code == 401
    login(b, "bobby")
    assert b.get("office/pages").is_success
    assert b.get("admin").status_code == 403
    assert grant(b, uid, "manager").status_code == 403
    assert grant(a, uid, "moderator").is_success
    login(b, "bobby")
    assert b.get("admin").json()["audit"] == []
    assert b.get("office/audit").status_code == 403
    assert a.get("office/audit").is_success
    assert b.get("office/posts").status_code == 403
    assert b.post("admin/verify/" + uid).status_code == 403
    assert b.post("admin/suspend/" + uid).status_code == 409
    assert grant(a, uid, "developer").is_success
    login(b, "bobby")
    assert b.get("office/overview").is_success
    assert b.get("admin").status_code == 403
    assert b.get("office/team").status_code == 403
    assert grant(a, uid, None).is_success
    login(b, "bobby")
    assert b.get("office/overview").status_code == 403
    assert a.get("office/history").json()[0]["target"] == "bobby"


def test_official_publishing(monkeypatch):
    a = owner(monkeypatch)
    b = member("bobby")
    with Session() as db:
        assert provision(db).id == provision(db).id
    assert login(b, "openbook").status_code == 401
    uid = a.get("office/pages").json()[0]["id"]
    assert a.post("admin/suspend/" + uid).status_code == 409
    assert a.post("admin/unverify/" + uid).status_code == 409
    assert grant(a, uid, "publisher").status_code == 409
    page = a.post("office/pages", json={"name": "OpenBook News", "handle": "news"})
    assert page.is_success
    assert b.get("profile/openbook_news").json()["person"]["official"]
    path = "office/pages/" + uid + "/posts"
    assert b.post(path, json={"body": "fake"}).status_code == 403
    own = b.get("me").json()["person"]["id"]
    assert (
        a.post("office/pages/" + own + "/posts", json={"body": "fake"}).status_code
        == 404
    )
    hello = a.post(path, json={"body": "hello"}).json()["id"]

    def home():
        return [i["id"] for i in b.get("feed").json()["items"]]

    assert home() == [hello]
    assert a.post(
        path,
        json={
            "body": "scheduled",
            "publish_at": (now() + timedelta(hours=1)).isoformat(),
            "days": 3,
        },
    ).is_success
    assert home() == [hello]
    pid = a.post(path, json={"body": "promoted", "days": 2}).json()["id"]
    assert set(home()) == {pid, hello}
    item = next(i for i in b.get("feed").json()["items"] if i["id"] == pid)
    assert (
        item["sponsored"]
        and item["author"]["name"] == "OpenBook"
        and item["author"]["verified"]
    )
    assert b.post("posts/" + pid + "/comments", json={"body": "Nice"}).is_success
    assert a.get("office/posts?sponsored=true").json()[1]["comments"] == 1
    controls = "office/posts/" + pid + "/"
    assert a.put(controls + "pause").is_success
    assert home() == [hello]
    assert a.put(controls + "resume").is_success
    assert a.put(controls + "edit", json={"body": "news"}).is_success
    assert b.post("connections/" + uid + "/follow").is_success
    assert len(b.get("feed").json()["items"]) == 2
    assert b.post("connections/" + uid + "/block").is_success
    assert not b.get("feed").json()["items"]
    assert a.put(controls + "remove").is_success
    assert a.get("feed?item=" + pid).status_code == 404


def test_switches_and_origin(monkeypatch):
    a = owner(monkeypatch)
    b = member("bobby")
    path = "office/features/registration"
    data = {"password": PASSWORD, "paused": True}
    assert b.put(path, json=data).status_code == 403
    a.headers["origin"] = "https://other.invalid"
    assert a.put(path, json=data).status_code == 403
    a.headers["origin"] = settings.office_origin
    assert a.put(path, json=data).is_success

    assert b.post("auth/register", json=form("clara")).status_code == 503
    assert a.put(path, json={**data, "paused": False}).is_success
    assert b.post("auth/register", json=form("clara")).is_success
