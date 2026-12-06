from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.models import AuditLog

from .conftest import make_user

pytestmark = pytest.mark.django_db

URL = "/api/v1/deliveries"


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def delivery(admin_client, standard_user, finance):
    res = admin_client.post(
        URL,
        {"item_name": "کابل شبکه Cat6", "quantity": "305", "unit": "متر", "recipient_id": standard_user.id, "project_id": finance.id},
        format="json",
    )
    assert res.status_code == 201, res.data
    return res.data


def test_admin_records_delivery(delivery, finance):
    assert delivery["status"] == "pending" and delivery["status_label"] == "در انتظار تأیید"
    assert delivery["quantity"] == 305 and delivery["unit"] == "متر"
    assert delivery["recipient"]["full_name"] == "علی رضایی"
    assert delivery["project"]["id"] == finance.id
    assert delivery["delivered_on"] == timezone.localdate().isoformat()


def test_delivery_validation(admin_client, standard_user):
    base = {"item_name": "x", "quantity": "1", "recipient_id": standard_user.id}
    assert admin_client.post(URL, {**base, "quantity": "0"}, format="json").status_code == 400
    assert admin_client.post(URL, {**base, "recipient_id": 9999}, format="json").status_code == 400
    tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
    assert admin_client.post(URL, {**base, "delivered_on": tomorrow}, format="json").status_code == 400
    # پروژه اختیاری است
    res = admin_client.post(URL, base, format="json")
    assert res.status_code == 201 and res.data["project"] is None and res.data["unit"] == "عدد"


def test_standard_user_cannot_create_or_see_others(user_client, delivery, standard_user):
    assert user_client.post(URL, {"item_name": "x", "quantity": 1, "recipient_id": standard_user.id}, format="json").status_code == 403
    other = make_user("sara")
    assert client_for(other).get(URL).data["count"] == 0
    assert client_for(other).get(f"{URL}/{delivery['id']}").status_code == 404
    assert client_for(other).post(f"{URL}/{delivery['id']}/confirm").status_code == 404


def test_recipient_confirms_receipt(admin_client, user_client, delivery):
    assert user_client.get(f"{URL}/pending-count").data["count"] == 1
    assert [d["id"] for d in user_client.get(URL).data["results"]] == [delivery["id"]]
    # مدیر نمی‌تواند به‌جای تحویل‌گیرنده تأیید کند
    assert admin_client.post(f"{URL}/{delivery['id']}/confirm").status_code == 403

    res = user_client.post(f"{URL}/{delivery['id']}/confirm", {}, format="json")
    assert res.status_code == 200 and res.data["status"] == "confirmed" and res.data["responded_at"]
    assert user_client.get(f"{URL}/pending-count").data["count"] == 0
    assert user_client.post(f"{URL}/{delivery['id']}/confirm").status_code == 400
    # پس از تأیید، قفل است
    assert admin_client.patch(f"{URL}/{delivery['id']}", {"quantity": "10"}, format="json").status_code == 400
    assert admin_client.delete(f"{URL}/{delivery['id']}").status_code == 400
    assert AuditLog.objects.filter(action="delivery.confirmed").exists()


def test_recipient_rejects_with_note_and_admin_corrects(admin_client, user_client, delivery):
    assert user_client.post(f"{URL}/{delivery['id']}/reject", {}, format="json").status_code == 400
    res = user_client.post(f"{URL}/{delivery['id']}/reject", {"note": "فقط ۲۰۰ متر رسید"}, format="json")
    assert res.data["status"] == "rejected" and res.data["response_note"] == "فقط ۲۰۰ متر رسید"
    assert admin_client.get(URL, {"status": "rejected"}).data["count"] == 1

    fixed = admin_client.patch(f"{URL}/{delivery['id']}", {"quantity": "200"}, format="json")
    assert fixed.status_code == 200 and fixed.data["status"] == "pending" and fixed.data["response_note"] == ""
    assert user_client.post(f"{URL}/{delivery['id']}/confirm").data["status"] == "confirmed"


def test_admin_deletes_pending_delivery(admin_client, delivery):
    assert admin_client.delete(f"{URL}/{delivery['id']}").status_code == 204
    assert admin_client.get(URL).data["count"] == 0
    assert AuditLog.objects.filter(action="delivery.deleted").exists()


def test_admin_scope_mine_and_filters(admin_client, admin_user, delivery, finance, sales):
    admin_client.post(URL, {"item_name": "بست", "quantity": 50, "recipient_id": admin_user.id, "project_id": sales.id}, format="json")
    assert admin_client.get(URL).data["count"] == 2
    assert admin_client.get(URL, {"scope": "mine"}).data["count"] == 1
    assert admin_client.get(URL, {"project": finance.id}).data["count"] == 1
    assert admin_client.get(URL, {"q": "کابل"}).data["count"] == 1
