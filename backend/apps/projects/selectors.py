from django.db.models import Count, Q, QuerySet

from apps.accounts.access import get_grants

from .models import Project


def projects_visible_to(user) -> QuerySet[Project]:
    """پروژه‌هایی که کاربر اجازه دیدنشان را دارد.

    - دارنده project.manage سراسری (مدیر کل): همه پروژه‌ها، فعال و غیرفعال.
    - بقیه: پروژه‌های فعالی که عضو آن‌اند، به‌علاوه پروژه‌هایی که نقش دامنه‌دار در آن دارند.
    مجوز project.view سراسری برای کاربر عادی یعنی «پروژه‌های خودم»، نه همه.
    """
    grants = get_grants(user)
    qs = Project.objects.annotate(
        member_count=Count("member_links", filter=Q(member_links__user__is_active=True), distinct=True)
    )
    if grants.has("project.manage"):
        return qs
    if not grants.has_any_scope("project.view"):
        return qs.none()
    scoped = grants.projects_for("project.view") or set()
    visible_ids = Project.objects.filter(
        Q(member_links__user=user) | Q(pk__in=scoped), is_active=True
    ).values("pk")
    return qs.filter(pk__in=visible_ids)


def can_view_project(user, project_id: int) -> bool:
    return projects_visible_to(user).filter(pk=project_id).exists()
