from conftest import Client, extract, form, login, member


def test_registration_and_profile_setup():
    c = Client()
    info = form("nora")
    assert "Travel" in c.get("auth/bootstrap").json()["topics"]
    assert (
        c.post("auth/register", json={**info, "topics": ["made-up"]}).status_code == 422
    )
    link = extract(
        c.post("auth/register", json={**info, "topics": ["Travel", "Books", "Travel"]})
    )
    assert c.put("profile/setup", json={}).status_code == 401
    assert c.post("auth/verify", json=link).is_success
    assert login(c, "nora").is_success
    me = c.get("me").json()
    assert me["has_interests"] and me["setup_pending"]
    assert c.get("feed/preferences").json()["topics"] == ["Books", "Travel"]
    assert c.put("profile/setup", json={"website": "not a URL"}).status_code == 422
    assert c.put(
        "profile/setup",
        json={"bio": "Hello", "location": "Dhaka", "website": "https://example.com"},
    ).is_success
    assert c.put("profile/setup", json={"bio": "older tab"}).is_success
    me = c.get("me").json()
    assert not me["setup_pending"] and me["details"]["bio"] == "Hello"
    assert me["details"]["location"] == "Dhaka"
    assert "has_interests" not in member("max").get("profile/nora").json()


def test_empty_interests_prompt_and_settings():
    c = member("ana")
    assert not c.get("me").json()["has_interests"]
    assert c.put("feed/preferences", json={"topics": ["Sports"]}).is_success
    assert c.get("me").json()["has_interests"]
    assert c.post("feed/reset").is_success
    assert not c.get("me").json()["has_interests"]
