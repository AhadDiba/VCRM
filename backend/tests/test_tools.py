from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.models import AuditLog
from apps.tools.models import ToolHandover

from .conftest import make_user

pytestmark = pytest.mark.django_db

TOOLS = "/api/v1/tools"


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def drill(admin_client):
    res = admin_client.post(TOOLS, {"name": "دریل بتن‌کن", "serial": "TL-001"}, format="json")
    assert res.status_code == 201, res.data
    return res.data


def test_admin_defines_tool_and_serial_is_unique(admin_client, drill):
    assert drill["current"] is None
    dup = admin_client.post(TOOLS, {"name": "دریل دوم", "serial": "TL-001"}, format="json")
    assert dup.status_code == 409
    # بدون کد هم مجاز است و چند ابزار بی‌کد می‌توانند وجود داشته باشند
    assert admin_client.post(TOOLS, {"name": "نردبان"}, format="json").status_code == 201
    assert admin_client.post(TOOLS, {"name": "نردبان"}, format="json").status_code == 201


def test_standard_user_cannot_manage_tools(user_client):
    assert user_client.get(TOOLS).status_code == 403
    assert user_client.post(TOOLS, {"name": "x"}, format="json").status_code == 403


def test_handover_return_and_history(admin_client, drill, standard_user, finance, sales):
    url = f"{TOOLS}/{drill['id']}"
    yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
    res = admin_client.post(
        f"{url}/handover",
        {"holder_id": standard_user.id, "project_id": finance.id, "handed_on": yesterday, "note": "با کیف"},
        format="json",
    )
    assert res.status_code == 201, res.data
    assert res.data["current"]["holder"]["full_name"] == "علی رضایی"
    assert res.data["current"]["project"]["name"] == finance.name

    # تا بازگشت ثبت نشود، دوباره تحویل نمی‌شود
    again = admin_client.post(f"{url}/handover", {"holder_id": standard_user.id, "project_id": sales.id}, format="json")
    assert again.status_code == 409

    # فیلترها
    assert [t["id"] for t in admin_client.get(TOOLS, {"status": "handed"}).data["results"]] == [drill["id"]]
    assert admin_client.get(TOOLS, {"status": "available"}).data["count"] == 0
    assert admin_client.get(TOOLS, {"project": finance.id}).data["count"] == 1
    assert admin_client.get(TOOLS, {"project": sales.id}).data["count"] == 0
    assert admin_client.get(TOOLS, {"holder": standard_user.id}).data["count"] == 1

    # کاربر ابزارهای خودش را می‌بیند
    mine = client_for(standard_user).get(f"{TOOLS}/mine").data
    assert [h["tool"]["name"] for h in mine] == ["دریل بتن‌کن"]

    # بازگشت پیش از تاریخ تحویل رد می‌شود
    early = (timezone.localdate() - timedelta(days=2)).isoformat()
    assert admin_client.post(f"{url}/return", {"returned_on": early}, format="json").status_code == 400
    res = admin_client.post(f"{url}/return", {"note": "سالم"}, format="json")
    assert res.status_code == 200 and res.data["current"] is None
    assert admin_client.post(f"{url}/return", {}, format="json").status_code == 400

    # تحویل دوباره در پروژه دیگر؛ تاریخچه هر دو را نشان می‌دهد
    assert admin_client.post(f"{url}/handover", {"holder_id": standard_user.id, "project_id": sales.id}, format="json").status_code == 201
    history = admin_client.get(f"{url}/history").data
    assert [h["project"]["id"] for h in history] == [sales.id, finance.id]
    assert history[1]["returned_on"] == timezone.localdate().isoformat()
    assert history[1]["return_note"] == "سالم" and history[1]["note"] == "با کیف"
    assert client_for(standard_user).get(f"{TOOLS}/mine", {"scope": "history"}).data[0]["project"]["id"] == finance.id

    actions = list(AuditLog.objects.filter(target_type="tools.tool").values_list("action", flat=True))
    assert actions.count("tool.handed_over") == 2 and "tool.returned" in actions


def test_handover_validation(admin_client, drill, standard_user, finance):
    url = f"{TOOLS}/{drill['id']}/handover"
    tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
    res = admin_client.post(url, {"holder_id": standard_user.id, "project_id": finance.id, "handed_on": tomorrow}, format="json")
    assert res.status_code == 400 and "handed_on" in res.data["fields"]
    assert admin_client.post(url, {"holder_id": 9999, "project_id": finance.id}, format="json").status_code == 400
    assert admin_client.post(url, {"holder_id": standard_user.id, "project_id": 9999}, format="json").status_code == 400


def test_cannot_deactivate_tool_while_handed_over(admin_client, drill, standard_user, finance):
    url = f"{TOOLS}/{drill['id']}"
    admin_client.post(f"{url}/handover", {"holder_id": standard_user.id, "project_id": finance.id}, format="json")
    assert admin_client.patch(url, {"is_active": False}, format="json").status_code == 400
    admin_client.post(f"{url}/return", {}, format="json")
    assert admin_client.patch(url, {"is_active": False}, format="json").data["is_active"] is False
    res = admin_client.post(f"{url}/handover", {"holder_id": standard_user.id, "project_id": finance.id}, format="json")
    assert res.status_code == 400


def test_project_tools_visible_to_members_only(admin_client, drill, standard_user, finance):
    admin_client.post(f"{TOOLS}/{drill['id']}/handover", {"holder_id": standard_user.id, "project_id": finance.id}, format="json")
    assert len(client_for(standard_user).get(f"/api/v1/projects/{finance.id}/tools").data) == 1
    outsider = make_user("sara")
    assert client_for(outsider).get(f"/api/v1/projects/{finance.id}/tools").status_code == 404
    assert len(admin_client.get(f"/api/v1/projects/{finance.id}/tools").data) == 1
    assert ToolHandover.objects.count() == 1
