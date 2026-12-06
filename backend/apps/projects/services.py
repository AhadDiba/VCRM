from django.db import transaction

from apps.audit.services import Actions, log_action
from apps.core.errors import DomainError

from .models import Project, UserProject

FIELDS = ("name", "location", "start_date", "description", "is_active")


@transaction.atomic
def create_project(*, actor, request, name: str, location: str, start_date, description: str = "") -> Project:
    project = Project.objects.create(name=name, location=location, start_date=start_date, description=description)
    log_action(Actions.PROJECT_CREATED, actor=actor, target=project, request=request, name=name)
    return project


@transaction.atomic
def update_project(*, actor, request, project: Project, data: dict) -> Project:
    project = Project.objects.select_for_update().get(pk=project.pk)
    changes = {}
    for field in FIELDS:
        if field in data and data[field] != getattr(project, field):
            changes[field] = [str(getattr(project, field)), str(data[field])]
            setattr(project, field, data[field])
    if changes:
        project.save()
        log_action(Actions.PROJECT_UPDATED, actor=actor, target=project, request=request, changes=changes)
    return project


@transaction.atomic
def set_members(*, actor, request, project: Project, user_ids: list[int]) -> None:
    from apps.accounts.models import User

    ids = set(user_ids)
    if User.objects.filter(pk__in=ids).count() != len(ids):
        raise DomainError("یک یا چند کاربر انتخاب‌شده وجود ندارد.", fields={"user_ids": ["کاربر نامعتبر است."]})
    current = set(UserProject.objects.filter(project=project).values_list("user_id", flat=True))
    UserProject.objects.filter(project=project, user_id__in=current - ids).delete()
    UserProject.objects.bulk_create([UserProject(user_id=u, project=project) for u in ids - current])
    if current != ids:
        log_action(
            Actions.PROJECT_MEMBERS_SET, actor=actor, target=project, request=request,
            added=sorted(ids - current), removed=sorted(current - ids),
        )
