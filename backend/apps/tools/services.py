from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.audit.services import Actions, log_action
from apps.core.errors import ConflictError, DomainError

from .models import Tool, ToolHandover

FIELDS = ("name", "serial", "description", "is_active")


def _check_serial(serial: str, exclude_id: int | None = None) -> None:
    if not serial:
        return
    qs = Tool.objects.filter(serial=serial)
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    if qs.exists():
        raise ConflictError("ابزار دیگری با این کد ثبت شده است.", fields={"serial": ["کد تکراری است."]})


def _check_date(value, field: str, not_before=None):
    today = timezone.localdate()
    if value is None:
        value = today
    if value > today:
        raise DomainError("تاریخ نمی‌تواند در آینده باشد.", fields={field: ["تاریخ آینده مجاز نیست."]})
    if not_before and value < not_before:
        raise DomainError(
            "تاریخ بازگشت نمی‌تواند پیش از تاریخ تحویل باشد.", fields={field: ["پیش از تاریخ تحویل است."]}
        )
    return value


@transaction.atomic
def create_tool(*, actor, request, name: str, serial: str = "", description: str = "") -> Tool:
    serial = serial.strip()
    _check_serial(serial)
    tool = Tool.objects.create(name=name.strip(), serial=serial, description=description, created_by=actor)
    log_action(Actions.TOOL_CREATED, actor=actor, target=tool, request=request, name=tool.name)
    return tool


@transaction.atomic
def update_tool(*, actor, request, tool: Tool, data: dict) -> Tool:
    tool = Tool.objects.select_for_update().get(pk=tool.pk)
    if "serial" in data:
        data = {**data, "serial": data["serial"].strip()}
        _check_serial(data["serial"], exclude_id=tool.pk)
    if data.get("is_active") is False and tool.handovers.filter(returned_on__isnull=True).exists():
        raise DomainError("ابزاری که تحویل کسی است را نمی‌توان غیرفعال کرد؛ اول بازگشت آن را ثبت کنید.")
    changes = {}
    for field in FIELDS:
        if field in data and data[field] != getattr(tool, field):
            changes[field] = [getattr(tool, field), data[field]]
            setattr(tool, field, data[field])
    if changes:
        tool.save()
        log_action(Actions.TOOL_UPDATED, actor=actor, target=tool, request=request, changes=changes)
    return tool


@transaction.atomic
def hand_over(*, actor, request, tool: Tool, holder, project, handed_on=None, note: str = "") -> ToolHandover:
    tool = Tool.objects.select_for_update().get(pk=tool.pk)
    if not tool.is_active:
        raise DomainError("این ابزار غیرفعال است.")
    if not holder.is_active:
        raise DomainError("کاربر انتخاب‌شده غیرفعال است.", fields={"holder_id": ["کاربر غیرفعال است."]})
    if not project.is_active:
        raise DomainError("پروژه انتخاب‌شده غیرفعال است.", fields={"project_id": ["پروژه غیرفعال است."]})
    if tool.handovers.filter(returned_on__isnull=True).exists():
        raise ConflictError("این ابزار هنوز تحویل کس دیگری است؛ اول بازگشت آن را ثبت کنید.")
    handed_on = _check_date(handed_on, "handed_on")
    last = tool.handovers.exclude(returned_on__isnull=True).order_by("-returned_on").first()
    if last and handed_on < last.returned_on:
        raise DomainError(
            "تاریخ تحویل نمی‌تواند پیش از آخرین بازگشت ابزار باشد.",
            fields={"handed_on": ["پیش از آخرین بازگشت است."]},
        )
    try:
        with transaction.atomic():
            handover = ToolHandover.objects.create(
                tool=tool, holder=holder, project=project, handed_on=handed_on, handed_by=actor, note=note.strip()
            )
    except IntegrityError as exc:  # درخواست هم‌زمان
        raise ConflictError("این ابزار هم‌زمان تحویل شد؛ صفحه را دوباره بارگذاری کنید.") from exc
    log_action(
        Actions.TOOL_HANDED_OVER, actor=actor, target=tool, request=request,
        holder_id=holder.pk, project_id=project.pk, handover_id=handover.pk,
    )
    return handover


@transaction.atomic
def return_tool(*, actor, request, tool: Tool, returned_on=None, note: str = "") -> ToolHandover:
    tool = Tool.objects.select_for_update().get(pk=tool.pk)
    handover = tool.handovers.filter(returned_on__isnull=True).first()
    if handover is None:
        raise DomainError("این ابزار تحویل کسی نیست.")
    handover.returned_on = _check_date(returned_on, "returned_on", not_before=handover.handed_on)
    handover.returned_by = actor
    handover.return_note = note.strip()
    handover.save(update_fields=["returned_on", "returned_by", "return_note"])
    log_action(
        Actions.TOOL_RETURNED, actor=actor, target=tool, request=request,
        holder_id=handover.holder_id, project_id=handover.project_id, handover_id=handover.pk,
    )
    return handover
