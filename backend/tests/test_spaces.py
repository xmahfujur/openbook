from conftest import member

from app.security import now


def uid(c):
    return c.get("me").json()["person"]["id"]


def pair():
    a, b = member("alice"), member("bobby")
    x, y = uid(a), uid(b)
    assert a.post(f"connections/{y}/request").is_success
    assert b.post(f"connections/{x}/accept").is_success
    return a, b, x, y


def test_circles_stay_private():
    a, b, x, y = pair()
    c = member("carol")
    data = {"name": "Close friends", "members": [y]}
    cid = a.put("spaces/circles", json=data).json()["id"]
    path = "spaces/circles/" + cid
    assert not c.delete(path).is_success
    assert not c.put("spaces/circles", json=data).is_success
    assert not a.post(
        "posts", json={"body": "oops", "audience": "public", "circle_id": cid}
    ).is_success
    pid = a.post(
        "posts", json={"body": "quiet", "audience": "private", "circle_id": cid}
    ).json()["id"]
    item = "feed?item=" + pid
    assert b.get(item).json()["items"][0]["circle"]
    assert c.get(item).status_code == 404
    assert not a.patch(
        "posts/" + pid, json={"body": "quiet", "audience": "public"}
    ).is_success
    share = b.post(
        "posts", json={"body": "copy", "original": pid, "audience": "public"}
    ).json()["id"]
    assert c.get("feed?item=" + share).status_code == 404
    assert b.post("connections/" + x + "/remove").is_success
    assert b.get(item).status_code == 404
    assert not a.get("spaces/circles").json()[0]["members"]
    assert a.delete(path).is_success
    assert a.get(item).json()["items"][0]["audience"] == "private"


def test_collab_accept_edit_revoke():
    a, b, x, y = pair()
    p = a.post(
        "posts", json={"body": "draft", "audience": "public", "collaborators": [y]}
    ).json()["id"]
    path = f"spaces/collab/{p}/{y}"
    assert b.get("spaces/preferences").json()["invites"] == 1
    assert not a.put(path, json={"action": "accept"}).is_success
    edit = {"action": "edit", "body": "together"}
    assert not b.put(path, json=edit).is_success
    assert b.put(path, json={"action": "accept"}).is_success
    assert b.put(path, json=edit).is_success
    post = a.get("feed?author=" + y).json()["items"][0]
    assert post["collaborators"][0]["id"] == y and post["body"] == "together"
    assert a.put(path, json={"action": "leave"}).is_success
    assert not b.put(path, json=edit).is_success


def test_questions():
    a, b, x, y = pair()
    path = "spaces/questions/" + x
    ask = {"body": "How are you?"}
    assert b.post(path, json=ask).status_code == 403
    assert a.put("spaces/anonymous", json={"enabled": True}).is_success
    assert b.post(path, json=ask).is_success
    assert b.get(path).json()["items"] == []
    q = a.get(path).json()["items"][0]
    assert y not in str(q) and "sender" not in q
    review = "spaces/review/" + q["id"]
    answer = {"action": "answer", "answer": "Fine!"}
    assert b.put(review, json=answer).status_code == 404
    assert a.put(review, json=answer).is_success
    assert b.get(path).json()["items"][0]["answer"] == "Fine!"
    assert a.put(review, json={"action": "mute"}).is_success
    assert b.post(path, json=ask).status_code == 403


def test_vault():
    a, b, x, y = pair()
    data = {"salt": "B" * 24, "proof": "C" * 60}
    path = "spaces/vault"
    assert a.post(path, json=data).is_success
    assert a.post(path, json=data).status_code == 409
    assert b.get(path).json() is None
    path += "/items"
    assert a.post(path, json={"ciphertext": "A" * 72}).is_success
    eid = a.get(path).json()[0]["id"]
    assert not b.get(path).json()
    assert b.delete(path + "/" + eid).status_code == 404
    assert a.delete(path + "/" + eid).is_success


def test_discovery_and_controls():
    a, b, x, y = pair()
    c = member("carol")
    for client, name in [(a, "alice"), (b, "bobby")]:
        assert client.put(
            "profile",
            json={
                "first_name": "A",
                "last_name": "B",
                "username": name,
                "location": "Dhaka, Bangladesh",
            },
        ).is_success
    for body in ["A forest garden #green", "A football game", "A telescope"]:
        assert b.post("posts", json={"body": body, "audience": "public"}).is_success
    assert c.post("posts", json={"body": "a new post", "audience": "public"}).is_success
    assert b.post("posts", json={"body": "secret", "audience": "private"}).is_success
    pulse = a.get("spaces/pulse?local=true").json()
    assert len(pulse["items"]) == 3 and ["#green", 1] in pulse["topics"]
    assert len(a.get("spaces/pulse?topic=Nature").json()["items"]) == 1
    assert b.get("spaces/memories").json()[0]["total"] == 4
    assert len(b.get("spaces/memories?year=" + str(now().year)).json()) == 4
    assert not a.get("spaces/memories").json()
    assert a.put("spaces/preferences", json={"mood": "calm"}).is_success
    assert a.get("feed").json()["items"][0]["reason"] == "mood"
    assert a.put(
        "spaces/preferences",
        json={"mix": {"friends": 0, "creators": 0, "recommended": 100}},
    ).is_success
    feed = a.get("feed").json()["items"]
    assert len(feed) == 1 and feed[0]["author"]["username"] == "carol"
    assert a.get("spaces/preferences").json()["mood"] == "calm"
