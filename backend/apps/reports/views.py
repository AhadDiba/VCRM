"""داشبورد: کاربران، پروژه‌ها، اعلان‌ها، رویدادها و شاخص‌های تسک. پیام‌ها در مرحله ۳ اضافه می‌شوند."""

from django.db.models import Count, F
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import get_grants
from apps.accounts.models import User
from apps.announcements.models import Announcement
from apps.announcements.views import AnnouncementSerializer
from apps.audit.models import AuditLog
from apps.audit.views import AuditLogSerializer
from apps.projects.selectors import projects_visible_to
from apps.projects.views import ProjectSerializer
from apps.tasks.models import Task
from apps.tasks.selectors import overdue_q, responsible_for, tasks_visible_to, with_card_data
from apps.tasks.views import TaskSerializer

MY_ACTIVE = [Task.Status.NEW, Task.Status.IN_PROGRESS, Task.Status.RETURNED]


def task_summary(user, grants) -> dict:
    visible = tasks_visible_to(user)
    counts = dict(visible.values_list("status").annotate(n=Count("id")).values_list("status", "n"))
    mine = (
        visible.filter(status__in=MY_ACTIVE)
        .filter(pk__in=Task.objects.filter(responsible_for(user.pk)).values("pk"))
        .order_by(F("due_at").asc(nulls_last=True), "-id")
    )
    data = {
        "by_status": {s: counts.get(s, 0) for s in Task.Status.values},
        "overdue": visible.filter(overdue_q()).count(),
        "mine": TaskSerializer(with_card_data(mine)[:6], many=True).data,
        "mine_count": mine.count(),
    }
    if grants.has_any_scope("task.approve"):
        waiting = visible.filter(status=Task.Status.DONE_BY_USER).order_by("updated_at")
        data["awaiting_approval"] = TaskSerializer(with_card_data(waiting)[:6], many=True).data
    return data


class DashboardView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        grants = get_grants(request.user)
        announcements = Announcement.objects.active().select_related("author")[:20]
        data = {
            "role": "admin" if grants.is_super_admin else "user",
            "announcements": AnnouncementSerializer(announcements, many=True).data,
            "projects": ProjectSerializer(projects_visible_to(request.user), many=True).data,
        }
        if grants.has_any_scope("task.view"):
            data["tasks"] = task_summary(request.user, grants)
        if grants.has("user.view"):
            data["stats"] = {
                "users_total": User.objects.count(),
                "users_active": User.objects.filter(is_active=True).count(),
                "projects_total": projects_visible_to(request.user).count(),
                "announcements_active": Announcement.objects.active().count(),
            }
        if grants.has("audit.view"):
            data["recent_activity"] = AuditLogSerializer(
                AuditLog.objects.select_related("actor")[:10], many=True
            ).data
        return Response(data)
