from django.db import transaction
from django.utils import timezone

from apps.audit.services import Actions, log_action
from apps.chat.realtime import notify_users
from apps.core.errors import DomainError

from .models import Payment

FIELDS = ("recipient", "amount", "paid_on", "reason", "method", "project", "note")


def _check(data: dict) -> None:
    recipient = data.get("recipient")
    if recipient is not None and not recipient.is_active:
        raise DomainError("دریافت‌کننده غیرفعال است.", fields={"recipient_id": ["کاربر غیرفعال است."]})
    if (paid_on := data.get("paid_on")) and paid_on > timezone.localdate():
        raise DomainError("تاریخ پرداخت نمی‌تواند در آینده باشد.", fields={"paid_on": ["تاریخ آینده مجاز نیست."]})


def _notify(*user_ids) -> None:
    notify_users(user_ids, {"type": "payment.updated"})


@transaction.atomic
def create_payment(*, actor, request, **data) -> Payment:
    if data.get("paid_on") is None:
        data["paid_on"] = timezone.localdate()
    _check(data)
    payment = Payment.objects.create(created_by=actor, **data)
    log_action(
        Actions.PAYMENT_CREATED, actor=actor, target=payment, request=request,
        recipient_id=payment.recipient_id, amount=payment.amount, reason=payment.reason,
    )
    _notify(payment.recipient_id)
    return payment


@transaction.atomic
def update_payment(*, actor, request, payment: Payment, data: dict) -> Payment:
    payment = Payment.objects.select_for_update().get(pk=payment.pk)
    _check(data)
    previous = payment.recipient_id
    changes = {}
    for field in FIELDS:
        if field in data and data[field] != getattr(payment, field):
            changes[field] = [str(getattr(payment, field)), str(data[field])]
            setattr(payment, field, data[field])
    if changes:
        payment.save()
        log_action(Actions.PAYMENT_UPDATED, actor=actor, target=payment, request=request, changes=changes)
        _notify(previous, payment.recipient_id)
    return payment


@transaction.atomic
def delete_payment(*, actor, request, payment: Payment) -> None:
    log_action(
        Actions.PAYMENT_DELETED, actor=actor, target=payment, request=request,
        recipient_id=payment.recipient_id, amount=payment.amount, reason=payment.reason, paid_on=str(payment.paid_on),
    )
    _notify(payment.recipient_id)
    payment.delete()
