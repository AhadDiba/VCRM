import pytest

pytestmark = pytest.mark.django_db

NEW = {"name": "پروژه آرمان", "location": "اصفهان، خیابان چهارباغ", "start_date": "2026-11-01"}


def test_admin_sees_all_standard_user_sees_only_own(admin_client, user_client, finance, sales):
    assert {p["id"] for p in admin_client.get("/api/v1/projects").data} == {finance.id, sales.id}
    own = user_client.get("/api/v1/projects").data
    assert [p["id"] for p in own] == [finance.id]
    assert own[0]["location"] == "تهران، ونک" and own[0]["start_date"] == "2026-03-21"


def test_standard_user_cannot_open_other_project(user_client, sales):
    assert user_client.get(f"/api/v1/projects/{sales.id}").status_code == 404


def test_admin_creates_project_with_location_and_start_date(admin_client):
    res = admin_client.post("/api/v1/projects", NEW, format="json")
    assert res.status_code == 201
    assert res.data["name"] == NEW["name"] and res.data["location"] == NEW["location"]
    assert res.data["start_date"] == "2026-11-01" and res.data["member_count"] == 0


def test_project_requires_name_location_and_start_date(admin_client):
    res = admin_client.post("/api/v1/projects", {}, format="json")
    assert res.status_code == 400
    assert set(res.data["fields"]) >= {"name", "location", "start_date"}


def test_admin_edits_project(admin_client, finance):
    res = admin_client.patch(f"/api/v1/projects/{finance.id}", {"location": "تهران، سعادت‌آباد"}, format="json")
    assert res.status_code == 200 and res.data["location"] == "تهران، سعادت‌آباد"


def test_standard_user_cannot_create_project(user_client):
    assert user_client.post("/api/v1/projects", NEW, format="json").status_code == 403


def test_set_members_and_activity(admin_client, admin_user, standard_user, sales):
    res = admin_client.put(
        f"/api/v1/projects/{sales.id}/members", {"user_ids": [standard_user.id, admin_user.id]}, format="json"
    )
    assert res.status_code == 204
    members = admin_client.get(f"/api/v1/projects/{sales.id}/members").data
    assert {m["username"] for m in members} == {"ali", "admin"}
    activity = admin_client.get(f"/api/v1/projects/{sales.id}/activity").data
    assert activity[0]["action"] == "project.members_set"
