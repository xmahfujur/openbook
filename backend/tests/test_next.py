from datetime import timedelta, date
import pyotp
from conftest import member, login, PASSWORD
from test_office import owner
from test_ranking import friend, publish, who, page, ids
from app.security import now
from app.models import Profile
from app.db import Session
from uuid import UUID


def test_factor():
    a = member("andy")
    payload = dict(password=PASSWORD)
    assert a.post("auth/passkey/options").json()["challenge"]
    assert a.post("auth/passkey/enroll", json=payload).json()["challenge"]
    assert a.post("auth/passkey/save", json={}).status_code == 400
    r = a.post("auth/protection/begin", json=payload)
    otp = pyotp.TOTP(r.json()["key"]).now()
    r = a.post("auth/protection/enable", json=dict(**payload, code=otp))
    code = r.json()["codes"][0]
    a.post("auth/logout")
    assert login(a, "andy").status_code == 428
    sign = lambda c: a.post(
        "auth/login", json=dict(**payload, identifier="andy", code=c)
    )
    assert sign(otp).status_code == 428
    assert sign(code).is_success
    assert sign(code).status_code == 428
    assert a.get("auth/protection").json()["remaining"] == 7
    assert a.post("export", json=payload).json()["users"][0]["username"] == "andy"


def test_studio():
    a, b = member("amber"), member("blue")
    pid = publish(a, "This is the first post on this profile")
    assert a.put("studio", json=dict(featured=[pid], education="Dhaka")).is_success
    assert b.get("showcase/amber").json()["data"]["featured"] == [pid]
    controls = dict(locked=True, hide_counts=True, measure=True, filters=["rude"])
    assert a.put("studio/privacy", json=controls).is_success
    assert not b.get("showcase/amber").json()["data"]
    assert pid not in ids(b)
    friend(a, b)
    assert pid in ids(b)
    assert (
        b.post("posts/" + pid + "/comments", json=dict(body="RUDE")).status_code == 403
    )
    assert b.put("posts/" + pid + "/reaction/like").is_success
    assert not page(b)["items"][0]["counts"]
    assert a.put("limit/blue?on=true").is_success
    assert (
        b.post("posts/" + pid + "/comments", json=dict(body="hello")).status_code == 403
    )
    assert b.post("attention/" + pid, json=dict(seconds=20, slides=2)).is_success
    assert a.get("hub/analytics").json()[0]["reach"] == 1
    assert b.put("studio/privacy", json={**controls, "measure": False}).is_success
    assert a.get("hub/analytics").json()[0]["reach"] == 0
    sid = a.post("stories", data={"caption": "my story"}).json()["id"]
    assert a.post("studio/highlights/" + sid).is_success
    assert (
        b.get("showcase/amber").json()["data"]["highlights"][0]["caption"] == "my story"
    )
    with Session.begin() as db:
        db.get(Profile, UUID(who(b))).birthday = date(date.today().year - 15, 1, 1)
    assert b.put("family/amber?action=invite").is_success
    assert a.put("family/blue?action=accept").is_success
    assert a.get("family").json()["links"][0]["accepted"]


def test_private_groups_and_live():
    a, b = member("anna"), member("bobby")
    gid = a.post(
        "hub", json=dict(kind="groups", title="Team", private=True, details="Private")
    ).json()["id"]
    path = "hub/" + gid
    assert "details" not in b.get(path).json()
    assert b.post(path + "/action", json=dict(action="join")).is_success
    assert not b.post(
        path + "/action", json=dict(action="publish", text="hello")
    ).is_success
    assert a.post(
        path + "/action", json=dict(action="approve", name="bobby")
    ).is_success
    assert b.post(
        path + "/action", json=dict(action="publish", text="hello")
    ).is_success
    assert a.get(path).json()["entries"][0]["body"] == "hello"
    assert a.post(path + "/action", json=dict(action="remove", name="bobby")).is_success
    assert "entries" not in b.get(path).json()
    lid = a.post("hub", json=dict(kind="live", title="Talking")).json()["id"]
    path = "hub/" + lid + "/stream"
    assert a.post(path, json=dict(kind="poll")).is_success
    assert b.post(path, json=dict(kind="watch", to="anna")).is_success
    assert a.post(path, json=dict(kind="poll")).json()[0]["by"] == "bobby"


def test_campaign_review_and_admin(monkeypatch):
    a, b, c = owner(monkeypatch), member("biz"), member("cal")
    post = publish(b, "New sports clothes")
    bid = b.post(
        "hub",
        json=dict(
            kind="ads",
            title="Sale",
            post_id=post,
            starts=(now() + timedelta(days=2)).isoformat(),
            link="https://example.org",
        ),
    ).json()["id"]
    review = "office/campaigns/" + bid + "?approve=true"
    assert b.put(review).status_code == 403
    assert a.put(review).is_success
    assert page(c, kind="home")["items"][0]["campaign"] == bid
    assert c.post(
        "attention/" + post, json=dict(seconds=12, slides=0, campaign=bid, click=True)
    ).is_success
    assert b.get("hub/" + bid).json()["clicks"] == 1
    assert c.post("pulse").is_success
    assert a.get("office/insights").json()["daily"] == 1
    assert a.post(
        "office/warnings", json=dict(name="cal", text="Example warning")
    ).is_success
    nid = c.post("pulse").json()["notices"][0]["id"]
    assert c.put("notices/" + nid, json=dict(text="Please review")).is_success
    assert a.put("office/notices/" + nid, json=dict(text="Reviewed")).is_success
    assert a.get("office/safety").is_success
    assert a.put(
        "office/rollouts/groups", json=dict(percent=0, password=PASSWORD)
    ).is_success
    assert b.get("hub?kind=groups").status_code == 403
    assert a.put(
        "office/rollouts/groups", json=dict(percent=100, password=PASSWORD)
    ).is_success
    assert b.get("hub?kind=groups").is_success
    assert a.put(
        "office/features/site", json=dict(paused=True, password=PASSWORD)
    ).is_success
    assert c.get("feed").status_code == 503
    assert a.put(
        "office/features/site", json=dict(paused=False, password=PASSWORD)
    ).is_success


def test_attention_and_duplicate_routing():
    a, b, c = member("alpha"), member("bravo"), member("cam")
    text = "Photography of the Long Beach at sunset on Sunday"
    post = publish(a, text)
    dup = publish(a, text)
    assert len(ids(b)) == 1
    assert ids(b, order="latest") == [dup, post]
    photo = publish(a, "Sunset photography")
    new = publish(c, "Economics news")
    assert ids(b)[0] == new
    assert b.post("attention/" + post, json=dict(seconds=24, slides=3)).is_success
    assert ids(b).index(photo) < ids(b).index(new)
    assert b.post("feed/reset").is_success
    assert ids(b)[0] == new


def test_market_pages_jobs_and_events():
    a, b = member("alice"), member("ben")
    friend(a, b)
    for kind in ("market", "pages", "jobs", "events"):
        payload = dict(
            kind=kind,
            title="Local " + kind,
            details="Explore nearby",
            area="Dhaka",
            price=12,
            starts=(now() + timedelta(hours=4)).isoformat(),
        )
        bid = a.post("hub", json=payload).json()["id"]
        path = "hub/" + bid
        if kind == "events":
            assert a.post(
                path + "/action", json=dict(action="invite", name="ben")
            ).is_success
            assert any(n["kind"] == "invite" for n in b.post("pulse").json()["notices"])
        assert b.post(path + "/action", json=dict(action="join")).is_success
        assert b.get("hub?kind=" + kind + "&joined=true").json()[0]["id"] == bid
        assert a.get(path).json()["members"][0]["name"] == "ben"
        assert a.post(path + "/action", json=dict(action="close")).is_success
        assert b.get(path).status_code == 404
