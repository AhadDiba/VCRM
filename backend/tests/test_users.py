import pytest
from rest_framework.test import APIClient

from apps.accounts.access import can
from apps.accounts.models import User

from .conftest import PASSWORD

pytestmark = pytest.mark.django_db

NEW_USER = {
    "username": "sara.k",
    "password": "Sara-Strong-2026",
    "first_name": "سارا",
    "last_name": "کریمی",
}


def test_admin_creates_user_in_multiple_projects(admin_client, finance, sales):
    res = admin_client.post("/api/v1/users", {**NEW_USER, "project_ids": [finance.id, sales.id]}, format="json")
    assert res.status_code == 201, res.data
    assert {d["id"] for d in res.data["projects"]} == {finance.id, sales.id}
    user = User.objects.get(username="sara.k")
    assert user.password != NEW_USER["password"]  # Hash شده
    assert user.check_password(NEW_USER["password"])
    assert can(user, "task.report")
    assert not can(user, "user.manage")


def test_standard_user_cannot_manage_users(user_client):
    assert user_client.get("/api/v1/users").status_code == 403
    assert user_client.post("/api/v1/users", NEW_USER, format="json").status_code == 403


def test_duplicate_username_is_case_insensitive(admin_client, standard_user):
    res = admin_client.post("/api/v1/users", {**NEW_USER, "username": "ALI"}, format="json")
    assert res.status_code == 409
    assert "username" in res.data["fields"]


def test_weak_password_rejected_with_persian_message(admin_client):
    res = admin_client.post("/api/v1/users", {**NEW_USER, "password": "12345678"}, format="json")
    assert res.status_code == 400
    assert res.data["fields"]["password"]


def test_invalid_username_characters(admin_client):
    res = admin_client.post("/api/v1/users", {**NEW_USER, "username": "علی"}, format="json")
    assert res.status_code == 400
    assert "username" in res.data["fields"]


def test_deactivated_user_loses_access(admin_client, standard_user):
    c = APIClient()
    c.post("/api/v1/auth/login", {"username": "ali", "password": PASSWORD}, format="json")
    assert c.get("/api/v1/auth/me").status_code == 200
    assert admin_client.post(f"/api/v1/users/{standard_user.id}/deactivate").status_code == 200
    assert c.get("/api/v1/auth/me").status_code in (401, 403)


def test_admin_cannot_deactivate_self(admin_client, admin_user):
    res = admin_client.post(f"/api/v1/users/{admin_user.id}/deactivate")
    assert res.status_code == 403


def test_admin_sets_password(admin_client, standard_user):
    res = admin_client.post(
        f"/api/v1/users/{standard_user.id}/set-password", {"password": "Brand-New-Pass-9"}, format="json"
    )
    assert res.status_code == 204
    standard_user.refresh_from_db()
    assert standard_user.check_password("Brand-New-Pass-9")


def test_update_user_projects(admin_client, standard_user, sales):
    res = admin_client.patch(f"/api/v1/users/{standard_user.id}", {"project_ids": [sales.id]}, format="json")
    assert res.status_code == 200
    assert [d["id"] for d in res.data["projects"]] == [sales.id]


def test_user_search_and_filter(admin_client, standard_user, finance):
    res = admin_client.get("/api/v1/users", {"search": "علی"})
    assert res.data["count"] == 1
    res = admin_client.get("/api/v1/users", {"project": finance.id})
    assert [u["username"] for u in res.data["results"]] == ["ali"]
