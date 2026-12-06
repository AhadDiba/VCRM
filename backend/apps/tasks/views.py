from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import require
from apps.core.errors import DomainError, NotFoundError
from apps.core.pagination import StandardPagination
from apps.projects.models import Project
from apps.projects.selectors import projects_visible_to

from . import services
from .models import Task, TaskAttachment, TaskReport, TaskStatusHistory
from .selectors import OPEN_STATUSES, overdue_q, responsible_for, tasks_visible_to, with_card_data

STATUS_LABELS = dict(Task.Status.choices)

# ---------------------------------------------------------------- Serializers


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


class PersonSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    full_name = serializers.CharField()


class AttachmentSerializer(serializers.ModelSerializer):
    uploaded_by = PersonSerializer(read_only=True)
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = TaskAttachment
        fields = ["id", "report_id", "original_name", "mime", "size", "uploaded_by", "created_at", "download_url"]

    def get_download_url(self, obj):
        return f"/api/v1/attachments/{obj.pk}/download"


class ReportSerializer(serializers.ModelSerializer):
    author = PersonSerializer(read_only=True)
    attachments = AttachmentSerializer(many=True, read_only=True)

    class Meta:
        model = TaskReport
        fields = ["id", "body", "work_date", "author", "created_at", "attachments"]


class HistorySerializer(serializers.ModelSerializer):
    changed_by = PersonSerializer(read_only=True)
    from_label = serializers.SerializerMethodField()
    to_label = serializers.SerializerMethodField()

    class Meta:
        model = TaskStatusHistory
        fields = ["id", "from_status", "from_label", "to_status", "to_label", "changed_by", "note", "created_at"]

    def get_from_label(self, obj):
        return STATUS_LABELS.get(obj.from_status, "")

    def get_to_label(self, obj):
        return STATUS_LABELS.get(obj.to_status, obj.to_status)


class TaskSerializer(serializers.ModelSerializer):
    """داده کارت و جدول. انتظار دارد QuerySet از with_card_data آمده باشد."""

    project = serializers.SerializerMethodField()
    assignees = serializers.SerializerMethodField()
    created_by = PersonSerializer(read_only=True)
    approved_by = PersonSerializer(read_only=True, allow_null=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    priority_label = serializers.CharField(source="get_priority_display", read_only=True)
    is_overdue = serializers.SerializerMethodField()
    report_count = serializers.IntegerField(read_only=True)
    attachment_count = serializers.IntegerField(read_only=True)
    last_report = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = [
            "id", "title", "description", "project", "assignment_type", "assignees", "priority",
            "priority_label", "status", "status_label", "due_at", "is_overdue", "progress", "created_by",
            "approved_by", "approved_at", "report_count", "attachment_count", "last_report",
            "created_at", "updated_at",
        ]

    def get_project(self, obj):
        return {"id": obj.project_id, "name": obj.project.name}

    def get_assignees(self, obj):
        return [{"id": link.user_id, "full_name": link.user.full_name} for link in obj.assignee_links.all()]

    def get_is_overdue(self, obj):
        from django.utils import timezone

        return bool(obj.due_at and obj.due_at < timezone.now() and obj.status != Task.Status.APPROVED)

    def get_last_report(self, obj):
        if not getattr(obj, "last_report_body", None):
            return None
        author = f"{obj.last_report_author_first} {obj.last_report_author_last}".strip()
        return {
            "body": obj.last_report_body[:200], "author_name": author,
            "work_date": _iso(obj.last_report_work_date), "created_at": obj.last_report_at,
        }


class TaskDetailSerializer(TaskSerializer):
    permissions = serializers.SerializerMethodField()

    class Meta(TaskSerializer.Meta):
        fields = [*TaskSerializer.Meta.fields, "permissions"]

    def get_permissions(self, obj):
        user = self.context["request"].user
        locked = obj.status == Task.Status.APPROVED
        work = services.can_work_on(user, obj)
        manage = services.can_manage(user, obj)
        return {
            "transitions": services.allowed_transitions(user, obj),
            "can_edit": manage and not locked,
            "can_archive": manage,
            "can_report": work and not locked,
            "can_attach": work and not locked,
            "can_update_progress": work and not locked,
        }


class TaskWriteSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    description = serializers.CharField(allow_blank=True, required=False, default="")
    project_id = serializers.IntegerField()
    assignment_type = serializers.ChoiceField(choices=Task.AssignmentType.choices)
    assignee_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    priority = serializers.ChoiceField(choices=Task.Priority.choices, required=False, default=Task.Priority.MEDIUM)
    due_at = serializers.DateTimeField(required=False, allow_null=True, default=None)


class TaskUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200, required=False)
    description = serializers.CharField(allow_blank=True, required=False)
    assignment_type = serializers.ChoiceField(choices=Task.AssignmentType.choices, required=False)
    assignee_ids = serializers.ListField(child=serializers.IntegerField(), required=False)
    priority = serializers.ChoiceField(choices=Task.Priority.choices, required=False)
    due_at = serializers.DateTimeField(required=False, allow_null=True)


class StatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Task.Status.choices)
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)
    report = serializers.CharField(allow_blank=True, required=False, default="")


class NoteSerializer(serializers.Serializer):
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)


class ProgressSerializer(serializers.Serializer):
    progress = serializers.IntegerField(min_value=0, max_value=100)


class ReportWriteSerializer(serializers.Serializer):
    body = serializers.CharField(allow_blank=True, max_length=10000)
    work_date = serializers.DateField(required=False, allow_null=True, default=None)


# ---------------------------------------------------------------- Helpers


def _int(value):
    try:
        return int(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _date_param(value: str | None, *, end: bool = False):
    if not value:
        return None
    dt = parse_datetime(value)
    if dt is None:
        d = parse_date(value)
        if d is None:
            raise DomainError("قالب تاریخ فیلتر نامعتبر است.", code="invalid")
        from datetime import datetime, time

        from django.utils import timezone

        dt = timezone.make_aware(datetime.combine(d, time.max if end else time.min))
    return dt


ORDERINGS = {
    "due_at": ["due_at", "-id"], "-due_at": ["-due_at", "-id"],
    "created_at": ["created_at", "id"], "-created_at": ["-created_at", "-id"],
    "priority": ["priority_rank", "-id"], "-priority": ["-priority_rank", "-id"],
    "updated_at": ["updated_at", "id"], "-updated_at": ["-updated_at", "-id"],
}


def filter_tasks(qs, params, user):
    if project := _int(params.get("project")):
        qs = qs.filter(project_id=project)
    if statuses := [s for s in params.get("status", "").split(",") if s in Task.Status.values]:
        qs = qs.filter(status__in=statuses)
    if params.get("open") in ("true", "1"):
        qs = qs.filter(status__in=OPEN_STATUSES)
    if priorities := [p for p in params.get("priority", "").split(",") if p in Task.Priority.values]:
        qs = qs.filter(priority__in=priorities)
    assignee = params.get("assignee")
    assignee_id = user.pk if assignee == "me" else _int(assignee)
    if assignee_id:
        qs = qs.filter(pk__in=Task.objects.filter(responsible_for(assignee_id)).values("pk"))
    if due_from := _date_param(params.get("due_from")):
        qs = qs.filter(due_at__gte=due_from)
    if due_to := _date_param(params.get("due_to"), end=True):
        qs = qs.filter(due_at__lte=due_to)
    if params.get("overdue") in ("true", "1"):
        qs = qs.filter(overdue_q())
    if search := params.get("search", "").strip():
        qs = qs.filter(title__icontains=search)
    return qs


def _visible_task(request, pk) -> Task:
    task = tasks_visible_to(request.user).filter(pk=pk).first()
    if task is None:
        raise NotFoundError("تسک پیدا نشد یا به آن دسترسی ندارید.")
    return task


def _detail(request, pk) -> dict:
    task = with_card_data(tasks_visible_to(request.user)).get(pk=pk)
    return TaskDetailSerializer(task, context={"request": request}).data


# ---------------------------------------------------------------- Views


class TaskListCreateView(APIView):
    def get_permissions(self):
        code = "task.view" if self.request.method == "GET" else "task.create"
        return [IsAuthenticated(), require(code)()]

    def get(self, request):
        qs = filter_tasks(tasks_visible_to(request.user), request.query_params, request.user)
        ordering = ORDERINGS.get(request.query_params.get("ordering", ""), ["-created_at", "-id"])
        qs = with_card_data(qs).order_by(*ordering)
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(TaskSerializer(page, many=True).data)

    def post(self, request):
        ser = TaskWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        project = Project.objects.filter(pk=data.pop("project_id")).first()
        if project is None or not projects_visible_to(request.user).filter(pk=project.pk).exists():
            raise DomainError("پروژه انتخاب‌شده وجود ندارد.", fields={"project_id": ["پروژه نامعتبر است."]})
        task = services.create_task(actor=request.user, request=request._request, project=project, **data)
        return Response(_detail(request, task.pk), status=status.HTTP_201_CREATED)


class TaskDetailView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request, pk):
        _visible_task(request, pk)
        return Response(_detail(request, pk))

    def patch(self, request, pk):
        task = _visible_task(request, pk)
        ser = TaskUpdateSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        services.update_task(actor=request.user, request=request._request, task=task, data=ser.validated_data)
        return Response(_detail(request, pk))

    def delete(self, request, pk):
        services.archive_task(actor=request.user, request=request._request, task=_visible_task(request, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class TaskStatusView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]

    def post(self, request, pk):
        task = _visible_task(request, pk)
        ser = StatusSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.change_status(
            actor=request.user, request=request._request, task=task, to_status=ser.validated_data["status"],
            note=ser.validated_data["note"], report=ser.validated_data["report"],
        )
        return Response(_detail(request, pk))


class _FixedTransitionView(APIView):
    """approve / return / reopen: میان‌بر خواناتر برای change_status."""

    permission_classes = [IsAuthenticated, require("task.view")]
    to_status = ""

    def post(self, request, pk):
        task = _visible_task(request, pk)
        ser = NoteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.change_status(
            actor=request.user, request=request._request, task=task, to_status=self.to_status,
            note=ser.validated_data["note"],
        )
        return Response(_detail(request, pk))


class TaskApproveView(_FixedTransitionView):
    to_status = Task.Status.APPROVED


class TaskReturnView(_FixedTransitionView):
    to_status = Task.Status.RETURNED


class TaskReopenView(_FixedTransitionView):
    to_status = Task.Status.RETURNED

    def post(self, request, pk):
        task = _visible_task(request, pk)
        if task.status != Task.Status.APPROVED:
            raise DomainError("فقط تسک تأییدشده قابل بازگشایی است.", code="invalid_transition")
        return super().post(request, pk)


class TaskProgressView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]

    def post(self, request, pk):
        task = _visible_task(request, pk)
        ser = ProgressSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.update_progress(
            actor=request.user, request=request._request, task=task, progress=ser.validated_data["progress"]
        )
        return Response(_detail(request, pk))


class TaskHistoryView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request, pk):
        task = _visible_task(request, pk)
        rows = task.status_history.select_related("changed_by")
        return Response(HistorySerializer(rows, many=True).data)


class TaskReportsView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request, pk):
        task = _visible_task(request, pk)
        rows = task.reports.select_related("author").prefetch_related("attachments__uploaded_by")
        return Response(ReportSerializer(rows, many=True).data)

    def post(self, request, pk):
        task = _visible_task(request, pk)
        ser = ReportWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        report = services.add_report(
            actor=request.user, request=request._request, task=task,
            body=ser.validated_data["body"], work_date=ser.validated_data["work_date"],
        )
        return Response(ReportSerializer(report).data, status=status.HTTP_201_CREATED)


class TaskAttachmentsView(APIView):
    permission_classes = [IsAuthenticated, require("task.view")]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request, pk):
        task = _visible_task(request, pk)
        rows = task.attachments.select_related("uploaded_by")
        return Response(AttachmentSerializer(rows, many=True).data)

    def post(self, request, pk):
        task = _visible_task(request, pk)
        report = None
        if report_id := _int(request.data.get("report_id")):
            report = TaskReport.objects.filter(pk=report_id, task=task).first()
            if report is None:
                raise DomainError("گزارش انتخاب‌شده وجود ندارد.", fields={"report_id": ["گزارش نامعتبر است."]})
        created = services.add_attachments(
            actor=request.user, request=request._request, task=task,
            uploads=request.FILES.getlist("files"), report=report,
        )
        return Response(AttachmentSerializer(created, many=True).data, status=status.HTTP_201_CREATED)


class AttachmentDownloadView(APIView):
    """دانلود از مسیر محافظت‌شده: دسترسی به تسک هر بار بررسی می‌شود؛ لینک مستقیم فایل وجود ندارد."""

    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request, pk):
        attachment = get_object_or_404(
            TaskAttachment.objects.filter(task__in=tasks_visible_to(request.user)), pk=pk
        )
        try:
            handle = attachment.file.open("rb")
        except FileNotFoundError as exc:
            raise NotFoundError("فایل پیوست روی سرور پیدا نشد.") from exc
        response = FileResponse(handle, as_attachment=True, filename=attachment.original_name, content_type=attachment.mime)
        response["Cache-Control"] = "private, no-store"
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return response


class TaskMetaView(APIView):
    """گزینه‌های فرم و فیلتر، تا برچسب‌ها فقط یک‌جا (Backend) تعریف شوند."""

    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request):
        from .files import ALLOWED_TYPES

        return Response(
            {
                "statuses": [{"value": v, "label": label} for v, label in Task.Status.choices],
                "priorities": [{"value": v, "label": label} for v, label in Task.Priority.choices],
                "assignment_types": [{"value": v, "label": label} for v, label in Task.AssignmentType.choices],
                "max_upload_mb": services.max_upload_mb(),
                "allowed_extensions": sorted(ALLOWED_TYPES),
            }
        )


class AwaitingApprovalCountView(APIView):
    """تعداد تسک‌هایی که مسئول «تمام شد» زده و منتظر تأیید این مدیرند (برای نشانگر منو)."""

    permission_classes = [IsAuthenticated, require("task.view")]

    def get(self, request):
        from apps.accounts.access import get_grants

        if not get_grants(request.user).has_any_scope("task.approve"):
            return Response({"count": 0})
        count = tasks_visible_to(request.user).filter(status=Task.Status.DONE_BY_USER).count()
        return Response({"count": count})
