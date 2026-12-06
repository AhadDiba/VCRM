from django.db import transaction
from django.utils import timezone

from apps.audit.services import Actions, log_action
from apps.chat.realtime import notify_users
from apps.core.errors import DomainError, PermissionDeniedError

from .models import Delivery

S = Delivery.Status
FIELDS = ("item_name", "quantity", "unit", "description", "recipient", "project", "delivered_on")


def _check(data: dict) -> None:
    recipient = data.get("recipient")
    if recipient is not None and not recipient.is_active:
        raise DomainError("تحویل‌گیرنده غیرفعال است.", fields={"recipient_id": ["کاربر غیرفعال است."]})
    if (delivered_on := data.get("delivered_on")) and delivered_on > timezone.localdate():
        raise DomainError("تاریخ تحویل نمی‌تواند در آینده باشد.", fields={"delivered_on": ["تاریخ آینده مجاز نیست."]})


def _notify(delivery: Delivery, *user_ids) -> None:
    notify_users(user_ids, {"type": "delivery.updated", "delivery_id": delivery.pk})


@transaction.atomic
def create_delivery(*, actor, request, **data) -> Delivery:
    data.setdefault("delivered_on", None)
    if data["delivered_on"] is None:
        data["delivered_on"] = timezone.localdate()
    _check(data)
    delivery = Delivery.objects.create(delivered_by=actor, **data)
    log_action(
        Actions.DELIVERY_CREATED, actor=actor, target=delivery, request=request,
        item_name=delivery.item_name, recipient_id=delivery.recipient_id, project_id=delivery.project_id,
    )
    _notify(delivery, delivery.recipient_id)
    return delivery


def _lock_pending(delivery: Delivery) -> Delivery:
    delivery = Delivery.objects.select_for_update().get(pk=delivery.pk)
    if delivery.status == S.CONFIRMED:
        raise DomainError("دریافت این کالا تأیید شده و دیگر قابل تغییر نیست.", code="delivery_locked")
    return delivery


@transaction.atomic
def update_delivery(*, actor, request, delivery: Delivery, data: dict) -> Delivery:
    delivery = _lock_pending(delivery)
    _check(data)
    previous_recipient = delivery.recipient_id
    changes = {}
    for field in FIELDS:
        if field in data and data[field] != getattr(delivery, field):
            changes[field] = [str(getattr(delivery, field)), str(data[field])]
            setattr(delivery, field, data[field])
    if changes:
        # ویرایش پس از «دریافت نشده» دوباره منتظر تأیید می‌ماند
        delivery.status, delivery.responded_at, delivery.response_note = S.PENDING, None, ""
        delivery.save()
        log_action(Actions.DELIVERY_UPDATED, actor=actor, target=delivery, request=request, changes=changes)
        _notify(delivery, previous_recipient, delivery.recipient_id)
    return delivery


@transaction.atomic
def delete_delivery(*, actor, request, delivery: Delivery) -> None:
    delivery = _lock_pending(delivery)
    log_action(
        Actions.DELIVERY_DELETED, actor=actor, target=delivery, request=request,
        item_name=delivery.item_name, recipient_id=delivery.recipient_id,
    )
    _notify(delivery, delivery.recipient_id)
    delivery.delete()


@transaction.atomic
def respond(*, actor, request, delivery: Delivery, confirm: bool, note: str = "") -> Delivery:
    delivery = Delivery.objects.select_for_update().get(pk=delivery.pk)
    if delivery.recipient_id != actor.pk:
        raise PermissionDeniedError("فقط تحویل‌گیرنده می‌تواند دریافت را تأیید کند.")
    if delivery.status != S.PENDING:
        raise DomainError("به این تحویل قبلاً پاسخ داده شده است.", code="already_responded")
    note = (note or "").strip()
    if not confirm and not note:
        raise DomainError("لطفاً توضیح دهید چه مشکلی پیش آمده است.", fields={"note": ["توضیح الزامی است."]})
    delivery.status = S.CONFIRMED if confirm else S.REJECTED
    delivery.responded_at = timezone.now()
    delivery.response_note = note
    delivery.save(update_fields=["status", "responded_at", "response_note", "updated_at"])
    log_action(
        Actions.DELIVERY_CONFIRMED if confirm else Actions.DELIVERY_REJECTED,
        actor=actor, target=delivery, request=request, item_name=delivery.item_name,
    )
    _notify(delivery, delivery.recipient_id, delivery.delivered_by_id)
    return delivery
