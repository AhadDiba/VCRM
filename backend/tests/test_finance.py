from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.models import AuditLog

from .conftest import make_user

pytestmark = pytest.mark.django_db

URL = "/api/v1/payments"


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def payment(admin_client, standard_user, finance):
    yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
    res = admin_client.post(
        URL,
        {
            "recipient_id": standard_user.id, "amount": 2_500_000, "paid_on": yesterday,
            "reason": "تنخواه خرید کابل", "method": "cash", "project_id": finance.id,
        },
        format="json",
    )
    assert res.status_code == 201, res.data
    return res.data


def test_admin_records_payment(payment, finance):
    assert payment["amount"] == 2_500_000 and payment["reason"] == "تنخواه خرید کابل"
    assert payment["method"] == "cash" and payment["method_label"] == "نقدی"
    assert payment["recipient"]["full_name"] == "علی رضایی" and payment["project"]["id"] == finance.id
    assert payment["paid_on"] == (timezone.localdate() - timedelta(days=1)).isoformat()
    assert AuditLog.objects.filter(action="payment.created").exists()


def test_payment_validation(admin_client, standard_user):
    base = {"recipient_id": standard_user.id, "amount": 1000, "reason": "حقوق"}
    assert admin_client.post(URL, {**base, "amount": 0}, format="json").status_code == 400
    assert admin_client.post(URL, {**base, "reason": "  "}, format="json").status_code == 400
    assert admin_client.post(URL, {**base, "recipient_id": 9999}, format="json").status_code == 400
    tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
    assert admin_client.post(URL, {**base, "paid_on": tomorrow}, format="json").status_code == 400
    res = admin_client.post(URL, base, format="json")
    assert res.status_code == 201 and res.data["paid_on"] == timezone.localdate().isoformat()
    assert res.data["method"] == "transfer" and res.data["project"] is None


def test_user_sees_only_own_payments_and_total(admin_client, user_client, payment, admin_user):
    other = make_user("sara")
    admin_client.post(URL, {"recipient_id": other.id, "amount": 900_000, "reason": "ایاب و ذهاب"}, format="json")
    admin_client.post(URL, {"recipient_id": payment["recipient"]["id"], "amount": 500_000, "reason": "اضافه‌کار"}, format="json")

    mine = user_client.get(URL).data
    assert mine["count"] == 2 and mine["total"] == 3_000_000
    assert {p["reason"] for p in mine["results"]} == {"تنخواه خرید کابل", "اضافه‌کار"}
    assert client_for(other).get(URL).data["total"] == 900_000
    assert client_for(other).get(f"{URL}/{payment['id']}").status_code == 404

    everything = admin_client.get(URL).data
    assert everything["count"] == 3 and everything["total"] == 3_900_000
    assert admin_client.get(URL, {"recipient": other.id}).data["total"] == 900_000
    assert admin_client.get(URL, {"q": "کابل"}).data["count"] == 1
    today = timezone.localdate().isoformat()
    assert admin_client.get(URL, {"from": today}).data["count"] == 2
    assert admin_client.get(URL, {"to": "bad"}).status_code == 400

    summary = admin_client.get(f"{URL}/summary").data
    assert summary[0]["total"] == 3_000_000 and summary[0]["recipient"]["full_name"] == "علی رضایی"


def test_standard_user_cannot_manage(user_client, payment, standard_user):
    assert user_client.post(URL, {"recipient_id": standard_user.id, "amount": 1, "reason": "x"}, format="json").status_code == 403
    assert user_client.patch(f"{URL}/{payment['id']}", {"amount": 1}, format="json").status_code == 403
    assert user_client.delete(f"{URL}/{payment['id']}").status_code == 403
    assert user_client.get(f"{URL}/summary").status_code == 403


def test_admin_edits_and_deletes(admin_client, user_client, payment):
    res = admin_client.patch(f"{URL}/{payment['id']}", {"amount": 3_000_000, "reason": "تنخواه خرید کابل و بست"}, format="json")
    assert res.status_code == 200 and res.data["amount"] == 3_000_000
    assert AuditLog.objects.filter(action="payment.updated").exists()
    assert admin_client.delete(f"{URL}/{payment['id']}").status_code == 204
    assert user_client.get(URL).data["count"] == 0
    assert AuditLog.objects.filter(action="payment.deleted").exists()
