from conftest import member


def test_profile_appearance_is_scoped_and_validated():
    owner, visitor = member("helena"), member("tiago")
    data = {"profile_theme": "aurora", "accent": "teal"}
    assert owner.put("profile/style", json=data).is_success
    assert owner.get("me").json()["details"]["accent"] == "teal"
    assert visitor.get("profile/helena").json()["profile_theme"] == "aurora"
    assert visitor.get("me").json()["details"]["accent"] == "blue"
    assert owner.put("profile/style", json={**data, "accent": "unknown"}).status_code == 422
