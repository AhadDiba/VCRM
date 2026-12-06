"""نوشتن تسک. همه تغییرها در تراکنش، با قفل ردیف برای وضعیت، و با ثبت هم‌زمان تاریخچه و Audit Log."""

from __future__ import annotations

from dataclasses import dataclass

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.access import get_grants, is_super_admin
from apps.accounts.models import User
from apps.audit.services import Actions, log_action
from apps.core.errors import DomainError, PermissionDeniedError
from apps.projects.models import Project, UserProject

from . import files, signals
from .models import Task, TaskAssignee, TaskAttachment, TaskReport, TaskStatusHistory
from .selectors import is_manager, is_responsible

S = Task.Status

LOCKED_MESSAGE = "تسک تأییدشده قفل است و قابل تغییر نیست."


# ---------------------------------------------------------------- ماشین وضعیت


@dataclass(frozen=True)
class Transition:
    by: str  # "responsible" | "manager" | "super_admin"
    note_required: bool = False
    report_required: bool = False


TRANSITIONS: dict[tuple[str, str], Transition] = {
    (S.NEW, S.IN_PROGRESS): Transition("responsible"),
    # «تمام شد»: مسئول از هر وضعیت باز می‌تواند پایان کار را به مدیر اعلام کند؛ توضیح اختیاری است
    (S.NEW, S.DONE_BY_USER): Transition("responsible"),
    (S.IN_PROGRESS, S.DONE_BY_USER): Transition("responsible"),
    (S.RETURNED, S.DONE_BY_USER): Transition("responsible"),
    (S.RETURNED, S.IN_PROGRESS): Transition("responsible"),
    (S.DONE_BY_USER, S.APPROVED): Transition("manager"),
    (S.DONE_BY_USER, S.RETURNED): Transition("manager", note_required=True),
    # بازگشایی تسک تأییدشده فقط توسط مدیر کل و با ثبت دلیل
    (S.APPROVED, S.RETURNED): Transition("super_admin", note_required=True),
}


def can_work_on(user, task: Task) -> bool:
    """مسئول تسک (با مجوز task.report) یا مدیر پروژه تسک."""
    if is_manager(user, task):
        return True
    return get_grants(user).has("task.report", task.project_id) and is_responsible(user, task)


def can_manage(user, task: Task) -> bool:
    return get_grants(user).has("task.assign", task.project_id) and is_manager(user, task)


def _allowed_by(user, task: Task, rule: Transition) -> bool:
    if rule.by == "super_admin":
        return is_super_admin(user)
    if rule.by == "manager":
        return is_manager(user, task)
    return can_work_on(user, task)


def allowed_transitions(user, task: Task) -> list[str]:
    return [to for (frm, to), rule in TRANSITIONS.items() if frm == task.status and _allowed_by(user, task, rule)]


# ---------------------------------------------------------------- اعتبارسنجی


def _check_project(actor, project: Project) -> None:
    if not project.is_active:
        raise DomainError("این پروژه غیرفعال است.", fields={"project_id": ["پروژه غیرفعال است."]})
    grants = get_grants(actor)
    if not (grants.has("task.create", project.pk) and grants.has("task.assign", project.pk)):
        raise PermissionDeniedError("شما مجوز ایجاد تسک در این پروژه را ندارید.")


def _validate_assignees(project: Project, assignment_type: str, assignee_ids: list[int]) -> list[int]:
    ids = sorted(set(assignee_ids or []))
    if assignment_type == Task.AssignmentType.PROJECT:
        if ids:
            raise DomainError(
                "برای تسک پروژه‌ای مسئول جداگانه انتخاب نمی‌شود.",
                fields={"assignee_ids": ["برای تسک پروژه‌ای مسئول جداگانه انتخاب نمی‌شود."]},
            )
        return []
    if not ids:
        raise DomainError("دست‌کم یک مسئول انتخاب کنید.", fields={"assignee_ids": ["دست‌کم یک مسئول انتخاب کنید."]})
    valid = set(
        UserProject.objects.filter(project=project, user_id__in=ids, user__is_active=True).values_list(
            "user_id", flat=True
        )
    )
    if valid != set(ids):
        raise DomainError(
            "مسئولان باید کاربران فعال و عضو همین پروژه باشند.",
            fields={"assignee_ids": ["مسئولان باید کاربران فعال و عضو همین پروژه باشند."]},
        )
    return ids


def _validate_due(due_at, *, field_changed: bool = True) -> None:
    if due_at is not None and field_changed and due_at <= timezone.now():
        raise DomainError("مهلت باید در آینده باشد.", fields={"due_at": ["مهلت باید در آینده باشد."]})


def _current_responsible_ids(task: Task) -> list[int]:
    if task.assignment_type == Task.AssignmentType.PROJECT:
        return list(
            UserProject.objects.filter(project_id=task.project_id, user__is_active=True).values_list(
                "user_id", flat=True
            )
        )
    return list(task.assignee_links.values_list("user_id", flat=True))


def _send_on_commit(signal, **kwargs) -> None:
    transaction.on_commit(lambda: signal.send(sender=Task, **kwargs))


def _lock(task: Task) -> Task:
    return Task.objects.select_for_update().get(pk=task.pk)


# ---------------------------------------------------------------- ایجاد و ویرایش


@transaction.atomic
def create_task(
    *,
    actor,
    request,
    title: str,
    project: Project,
    assignment_type: str,
    assignee_ids: list[int] | None = None,
    description: str = "",
    priority: str = Task.Priority.MEDIUM,
    due_at=None,
) -> Task:
    _check_project(actor, project)
    ids = _validate_assignees(project, assignment_type, assignee_ids or [])
    _validate_due(due_at)
    task = Task.objects.create(
        title=title.strip(),
        description=description.strip(),
        project=project,
        created_by=actor,
        assignment_type=assignment_type,
        priority=priority,
        due_at=due_at,
    )
    TaskAssignee.objects.bulk_create([TaskAssignee(task=task, user_id=u) for u in ids])
    TaskStatusHistory.objects.create(task=task, from_status="", to_status=S.NEW, changed_by=actor)
    log_action(
        Actions.TASK_CREATED, actor=actor, target=task, request=request,
        title=task.title, project_id=project.pk, assignment_type=assignment_type, assignee_ids=ids,
    )
    _send_on_commit(signals.task_assigned, task=task, user_ids=_current_responsible_ids(task), actor=actor)
    return task


EDITABLE_FIELDS = ("title", "description", "priority", "due_at")


@transaction.atomic
def update_task(*, actor, request, task: Task, data: dict) -> Task:
    task = _lock(task)
    if not can_manage(actor, task):
        raise PermissionDeniedError("فقط مدیر می‌تواند تسک را ویرایش کند.")
    if task.status == S.APPROVED:
        raise DomainError(LOCKED_MESSAGE, code="task_locked")

    changes: dict[str, list] = {}
    for field in EDITABLE_FIELDS:
        if field in data and data[field] != getattr(task, field):
            if field == "due_at":
                _validate_due(data[field])
            value = data[field].strip() if isinstance(data[field], str) else data[field]
            changes[field] = [str(getattr(task, field) or ""), str(value or "")]
            setattr(task, field, value)

    new_assignees: list[int] = []
    if "assignment_type" in data or "assignee_ids" in data:
        assignment_type = data.get("assignment_type", task.assignment_type)
        before = set(task.assignee_links.values_list("user_id", flat=True))
        requested = data.get("assignee_ids", list(before) if assignment_type == task.assignment_type else [])
        ids = set(_validate_assignees(task.project, assignment_type, requested))
        if assignment_type != task.assignment_type:
            changes["assignment_type"] = [task.assignment_type, assignment_type]
            if assignment_type == Task.AssignmentType.PROJECT:
                new_assignees = [
                    u for u in UserProject.objects.filter(project_id=task.project_id, user__is_active=True)
                    .values_list("user_id", flat=True) if u not in before
                ]
            task.assignment_type = assignment_type
        if ids != before:
            TaskAssignee.objects.filter(task=task, user_id__in=before - ids).delete()
            TaskAssignee.objects.bulk_create([TaskAssignee(task=task, user_id=u) for u in ids - before])
            changes["assignee_ids"] = [sorted(before), sorted(ids)]
            new_assignees += sorted(ids - before)

    if changes:
        task.save()
        log_action(
            Actions.TASK_UPDATED, actor=actor, target=task, request=request,
            project_id=task.project_id, changes=changes,
        )
    if new_assignees:
        _send_on_commit(signals.task_assigned, task=task, user_ids=new_assignees, actor=actor)
    return task


@transaction.atomic
def archive_task(*, actor, request, task: Task) -> None:
    task = _lock(task)
    if not can_manage(actor, task):
        raise PermissionDeniedError("فقط مدیر می‌تواند تسک را بایگانی کند.")
    task.archived_at = timezone.now()
    task.save(update_fields=["archived_at", "updated_at"])
    log_action(Actions.TASK_ARCHIVED, actor=actor, target=task, request=request, project_id=task.project_id)


# ---------------------------------------------------------------- وضعیت و پیشرفت


@transaction.atomic
def change_status(*, actor, request, task: Task, to_status: str, note: str = "", report: str = "") -> Task:
    """تنها مسیر تغییر وضعیت. ردیف قفل می‌شود تا دو تغییر هم‌زمان یکدیگر را بازنویسی نکنند."""
    task = _lock(task)
    note, report = (note or "").strip(), (report or "").strip()
    rule = TRANSITIONS.get((task.status, to_status))
    if rule is None:
        if task.status == S.APPROVED:
            raise DomainError(LOCKED_MESSAGE, code="task_locked")
        raise DomainError("این تغییر وضعیت مجاز نیست.", code="invalid_transition")
    if not _allowed_by(actor, task, rule):
        raise PermissionDeniedError("شما مجوز این تغییر وضعیت را ندارید.")
    if rule.note_required and not note:
        raise DomainError("ثبت توضیح برای این تغییر وضعیت الزامی است.", fields={"note": ["توضیح الزامی است."]})
    if rule.report_required and not report:
        raise DomainError(
            "برای اعلام انجام کار، ثبت گزارش الزامی است.", fields={"report": ["گزارش کار الزامی است."]}
        )

    from_status = task.status
    created_report = None
    if report:
        created_report = TaskReport.objects.create(
            task=task, author=actor, body=report, work_date=timezone.localdate()
        )
    task.status = to_status
    update_fields = ["status", "updated_at"]
    if to_status == S.DONE_BY_USER:
        task.progress = 100
        update_fields.append("progress")
    if to_status == S.APPROVED:
        task.approved_by, task.approved_at = actor, timezone.now()
        update_fields += ["approved_by", "approved_at"]
    elif from_status == S.APPROVED:
        task.approved_by, task.approved_at = None, None
        update_fields += ["approved_by", "approved_at"]
    task.save(update_fields=update_fields)

    TaskStatusHistory.objects.create(task=task, from_status=from_status, to_status=to_status, changed_by=actor, note=note)
    log_action(
        Actions.TASK_STATUS_CHANGED, actor=actor, target=task, request=request,
        project_id=task.project_id, from_status=from_status, to_status=to_status,
    )
    _send_on_commit(
        signals.task_status_changed, task=task, from_status=from_status, to_status=to_status, actor=actor, note=note
    )
    if created_report is not None:
        _send_on_commit(signals.task_reported, task=task, report=created_report, actor=actor)
    return task


@transaction.atomic
def update_progress(*, actor, request, task: Task, progress: int) -> Task:
    task = _lock(task)
    if task.status == S.APPROVED:
        raise DomainError(LOCKED_MESSAGE, code="task_locked")
    if not can_work_on(actor, task):
        raise PermissionDeniedError("فقط مسئول تسک می‌تواند پیشرفت را ثبت کند.")
    if not 0 <= progress <= 100:
        raise DomainError("پیشرفت باید بین ۰ تا ۱۰۰ باشد.", fields={"progress": ["مقدار نامعتبر است."]})
    if progress != task.progress:
        previous = task.progress
        task.progress = progress
        task.save(update_fields=["progress", "updated_at"])
        log_action(
            Actions.TASK_PROGRESS_UPDATED, actor=actor, target=task, request=request,
            project_id=task.project_id, progress=[previous, progress],
        )
    return task


# ---------------------------------------------------------------- گزارش و پیوست


def _check_work_date(work_date, task: Task):
    today = timezone.localdate()
    if work_date is None:
        return today
    if work_date > today:
        raise DomainError("تاریخ کار نمی‌تواند در آینده باشد.", fields={"work_date": ["تاریخ آینده مجاز نیست."]})
    if work_date < task.project.start_date:
        raise DomainError(
            "تاریخ کار نمی‌تواند پیش از تاریخ شروع پروژه باشد.",
            fields={"work_date": ["پیش از شروع پروژه است."]},
        )
    return work_date


@transaction.atomic
def add_report(*, actor, request, task: Task, body: str, work_date=None) -> TaskReport:
    """گزارش‌ها افزایشی‌اند: فقط اضافه می‌شوند و هرگز ویرایش یا حذف نمی‌شوند."""
    task = _lock(task)
    if task.status == S.APPROVED:
        raise DomainError(LOCKED_MESSAGE, code="task_locked")
    if not can_work_on(actor, task):
        raise PermissionDeniedError("فقط مسئول تسک می‌تواند گزارش ثبت کند.")
    body = (body or "").strip()
    if not body:
        raise DomainError("متن گزارش نمی‌تواند خالی باشد.", fields={"body": ["متن گزارش الزامی است."]})
    work_date = _check_work_date(work_date, task)
    report = TaskReport.objects.create(task=task, author=actor, body=body, work_date=work_date)
    Task.objects.filter(pk=task.pk).update(updated_at=timezone.now())
    log_action(
        Actions.TASK_REPORTED, actor=actor, target=task, request=request,
        project_id=task.project_id, report_id=report.pk,
    )
    _send_on_commit(signals.task_reported, task=task, report=report, actor=actor)
    return report


def add_attachments(*, actor, request, task: Task, uploads: list, report: TaskReport | None = None) -> list[TaskAttachment]:
    if not uploads:
        raise DomainError("فایلی انتخاب نشده است.", fields={"files": ["فایلی انتخاب نشده است."]})
    if len(uploads) > files.MAX_FILES_PER_REQUEST:
        raise DomainError(f"حداکثر {files.MAX_FILES_PER_REQUEST} فایل در هر بار مجاز است.", fields={"files": ["تعداد فایل زیاد است."]})
    for upload in uploads:
        files.validate_upload(upload)

    saved: list[str] = []
    try:
        with transaction.atomic():
            task = _lock(task)
            if task.status == S.APPROVED:
                raise DomainError(LOCKED_MESSAGE, code="task_locked")
            if not can_work_on(actor, task):
                raise PermissionDeniedError("شما مجوز افزودن پیوست به این تسک را ندارید.")
            if report is not None and (report.task_id != task.pk or (report.author_id != actor.pk and not is_manager(actor, task))):
                raise PermissionDeniedError("این گزارش متعلق به شما یا این تسک نیست.")
            created = []
            for upload in uploads:
                stored = files.store_upload(upload, folder=f"tasks/{task.pk}")
                saved.append(stored.path)
                created.append(
                    TaskAttachment.objects.create(
                        task=task, report=report, uploaded_by=actor, file=stored.path,
                        original_name=stored.original_name, mime=stored.mime, size=stored.size, sha256=stored.sha256,
                    )
                )
            log_action(
                Actions.TASK_ATTACHMENT_ADDED, actor=actor, target=task, request=request,
                project_id=task.project_id, files=[a.original_name for a in created],
            )
            return created
    except Exception:
        # اگر تراکنش برگشت خورد، فایل‌های ذخیره‌شده روی دیسک یتیم نمانند
        files.delete_stored(saved)
        raise


def max_upload_mb() -> int:
    return settings.FILE_UPLOAD_MAX_SIZE // (1024 * 1024)


def assignable_users(project: Project):
    return User.objects.filter(project_links__project=project, is_active=True).order_by("first_name", "last_name")
