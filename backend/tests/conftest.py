from datetime import date

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Role, User, UserRole
from apps.accounts.rbac import STANDARD, SUPER_ADMIN
from apps.accounts.services import sync_rbac

PASSWORD = "Str0ng-Passw0rd!"


@pytest.fixture(autouse=True)
def _rbac(db):
    sync_rbac()


@pytest.fixture(autouse=True)
def _clear_cache():
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


def make_user(username: str, role: str = STANDARD, projects=(), **extra) -> User:
    user = User.objects.create_user(
        username=username, password=PASSWORD, first_name=extra.pop("first_name", "نام"),
        last_name=extra.pop("last_name", "خانوادگی"), **extra,
    )
    UserRole.objects.create(user=user, role=Role.objects.get(code=role))
    for project in projects:
        user.project_links.create(project=project)
    return user


@pytest.fixture
def admin_user(db):
    return make_user("admin", SUPER_ADMIN, first_name="مدیر", last_name="کل")


@pytest.fixture
def finance(db):
    from apps.projects.models import Project

    return Project.objects.create(name="برج آفتاب", location="تهران، ونک", start_date=date(2026, 3, 21))


@pytest.fixture
def sales(db):
    from apps.projects.models import Project

    return Project.objects.create(name="مجتمع نگین", location="کرج، گوهردشت", start_date=date(2026, 6, 1))


@pytest.fixture
def standard_user(db, finance):
    return make_user("ali", projects=[finance], first_name="علی", last_name="رضایی")


@pytest.fixture
def client():
    return APIClient()


@pytest.fixture
def admin_client(admin_user):
    c = APIClient()
    c.force_authenticate(admin_user)
    return c


@pytest.fixture
def user_client(standard_user):
    c = APIClient()
    c.force_authenticate(standard_user)
    return c
