from django.db.models import Exists, OuterRef, Prefetch, Q, QuerySet

from .models import User, UserRole
from .rbac import SUPER_ADMIN


def users_list(*, search: str = "", project_id: int | None = None, is_active: bool | None = None) -> QuerySet[User]:
    from apps.projects.models import Project

    super_admin = UserRole.objects.filter(user=OuterRef("pk"), role__code=SUPER_ADMIN, project__isnull=True)
    qs = (
        User.objects.annotate(is_super_admin=Exists(super_admin))
        .prefetch_related(Prefetch("projects", queryset=Project.objects.order_by("name")))
        .order_by("first_name", "last_name", "id")
    )
    if search:
        qs = qs.filter(
            Q(username__icontains=search) | Q(first_name__icontains=search) | Q(last_name__icontains=search)
        )
    if project_id:
        qs = qs.filter(projects__id=project_id)
    if is_active is not None:
        qs = qs.filter(is_active=is_active)
    return qs.distinct()
