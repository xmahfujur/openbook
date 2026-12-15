from conftest import login, member

from app.admin import bootstrap
from app.config import settings


def publish(client, audience="public", layout="collage"):
    response = client.post(
        "posts", json=dict(body="Photo", audience=audience, layout=layout)
    )
    assert response.is_success, response.text
    return response.json()["id"]


def test_threads_and_previews():
    a, b, c = member("alana"), member("bobby"), member("clara")
    pid = publish(a)
    path = f"posts/{pid}/comments"

    def reply(client, body, parent=None):
        return client.post(path, json=dict(body=body, parent=parent)).json()["id"]

    root = reply(b, "hello")
    child = reply(a, "hi", root)
    grandchild = reply(c, "there", child)
    other = reply(a, "second")
    reply(a, "third")
    assert b.put(f"comments/{other}/like?liked=true").is_success
    assert b.put(f"comments/{other}/like?liked=true").is_success
    post = a.get("feed").json()["items"][0]
    assert post["comments"] == 5
    assert [r["id"] for r in post["previews"]] == [root, other]
    assert post["previews"][0]["replies"] == 1
    assert post["previews"][1]["likes"] == 1
    assert len(a.get(path + "?order=relevant").json()) == 3
    assert a.get(path + "?order=newest&parent=" + root).json()[0]["id"] == child
    assert b.put(f"comments/{other}/like?liked=false").is_success
    assert c.post(
        "connections/" + b.get("me").json()["person"]["id"] + "/block"
    ).is_success
    assert c.put(f"comments/{root}/like?liked=true").status_code == 404
    assert c.get(path + "?order=relevant").json()[0]["id"] == child
    assert c.get("feed?item=" + pid).json()["items"][0]["previews"][0]["parent"] is None
    assert b.delete("comments/" + root).is_success
    assert c.put(f"comments/{grandchild}/like?liked=true").status_code == 404


def test_admin_and_layout(monkeypatch):
    a, b = member("alana"), member("bobby")
    uid = b.get("me").json()["person"]["id"]
    assert not b.get("me").json()["person"]["verified"]
    assert b.post("admin/verify/" + uid).status_code == 403
    assert b.get("admin/content?kind=post").status_code == 403
    monkeypatch.setattr(settings, "admin_email", "alana@example.org")
    bootstrap()
    login(a, "alana")
    assert a.post("admin/verify/" + uid).is_success
    assert b.get("me").json()["person"]["verified"]
    assert a.get("admin?q=@bobby").json()["users"][0]["verified"]
    assert a.get("admin").json()["stats"]["verified"] == 1
    pid = publish(b, layout="carousel")
    private = publish(b, "private")
    comment = b.post(f"posts/{pid}/comments", json={"body": "hello"}).json()["id"]
    assert a.get("admin/content?kind=comment&q=hello").json()[0]["id"] == comment
    assert a.get("admin/content?kind=story").json() == []
    assert a.get("admin/content?kind=post").json()[0]["id"] == pid
    assert a.delete("admin/content/post/" + private).status_code == 404
    assert a.get("feed?item=" + pid).json()["items"][0]["layout"] == "carousel"
    update = dict(body="edited", audience="public", layout="collage")
    assert b.patch("posts/" + pid, json=update).is_success
    assert (
        b.patch("posts/" + pid, json={**update, "layout": "other"}).status_code == 422
    )
    post = a.get("feed?item=" + pid).json()["items"][0]
    assert post["layout"] == "collage" and post["author"]["verified"]
    assert a.delete("admin/content/comment/" + comment).is_success
    assert a.delete("admin/content/post/" + pid).is_success
    assert a.post("admin/unverify/" + uid).is_success
    assert not b.get("me").json()["person"]["verified"]
    assert a.get("admin").json()["history"][0]["action"] == "unverify"
