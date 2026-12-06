"""خواندن تسک‌ها. هر فهرست از ابتدا به داده‌های مجاز کاربر محدود می‌شود (tasks_visible_to)."""

from django.db.models import Case, Count, IntegerField, OuterRef, Q, QuerySet, Subquery, Value, When
from django.utils import timezone

from apps.accounts.access import get_grants
from apps.projects.models import UserProject

from .models import PRIORITY_RANK, Task, TaskAssignee, TaskReport

OPEN_STATUSES = [Task.Status.NEW, Task.Status.IN_PROGRESS, Task.Status.DONE_BY_USER, Task.Status.RETURNED]


def tasks_visible_to(user) -> QuerySet[Task]:
    """تسک‌های قابل مشاهده برای کاربر.

    - دارنده task.approve سراسری (مدیر کل): همه تسک‌های بایگانی‌نشده.
    - دارنده task.approve دامنه‌دار (مدیر پروژه آینده): همه تسک‌های پروژه‌های خودش.
    - هر کاربر با task.view: تسک‌هایی که مسئول آن‌هاست و تسک‌های پروژه‌های فعالی که عضو آن‌هاست.
    """
    grants = get_grants(user)
    qs = Task.objects.filter(archived_at__isnull=True)
    if not grants.has_any_scope("task.view"):
        return qs.none()
    if grants.has("task.approve"):
        return qs
    managed = grants.projects_for("task.approve") or set()
    member_projects = UserProject.objects.filter(user=user, project__is_active=True).values("project_id")
    assigned = TaskAssignee.objects.filter(user=user).values("task_id")
    return qs.filter(Q(project_id__in=member_projects) | Q(pk__in=assigned) | Q(project_id__in=managed))


def responsible_for(user_id: int) -> Q:
    """شرط «کاربر مسئول این تسک است»: مسئول مستقیم، یا عضو پروژهٔ تسک پروژه‌ای."""
    return Q(assignee_links__user_id=user_id) | Q(
        assignment_type=Task.AssignmentType.PROJECT, project__member_links__user_id=user_id
    )


def overdue_q(now=None) -> Q:
    """«عقب‌افتاده» ذخیره نمی‌شود: مهلت گذشته و هنوز تأیید نشده."""
    return Q(due_at__lt=now or timezone.now()) & ~Q(status=Task.Status.APPROVED)


def with_card_data(qs: QuerySet[Task]) -> QuerySet[Task]:
    """داده‌های لازم برای کارت و جدول تسک با تعداد Query ثابت."""
    last_report = TaskReport.objects.filter(task=OuterRef("pk")).order_by("-created_at", "-id")
    return (
        qs.select_related("project", "created_by", "approved_by")
        .prefetch_related("assignee_links__user")
        .annotate(
            report_count=Count("reports", distinct=True),
            attachment_count=Count("attachments", distinct=True),
            last_report_body=Subquery(last_report.values("body")[:1]),
            last_report_at=Subquery(last_report.values("created_at")[:1]),
            last_report_work_date=Subquery(last_report.values("work_date")[:1]),
            last_report_author_first=Subquery(last_report.values("author__first_name")[:1]),
            last_report_author_last=Subquery(last_report.values("author__last_name")[:1]),
            priority_rank=Case(
                *[When(priority=p, then=Value(r)) for p, r in PRIORITY_RANK.items()],
                default=Value(0),
                output_field=IntegerField(),
            ),
        )
    )


def is_responsible(user, task: Task) -> bool:
    if task.assignment_type == Task.AssignmentType.PROJECT:
        return UserProject.objects.filter(user=user, project_id=task.project_id).exists()
    return TaskAssignee.objects.filter(task=task, user=user).exists()


def is_manager(user, task: Task) -> bool:
    return get_grants(user).has("task.approve", task.project_id)
