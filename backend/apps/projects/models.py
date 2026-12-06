from django.conf import settings
from django.db import models

from apps.core.models import TimeStampedModel


class Project(TimeStampedModel):
    name = models.CharField("نام پروژه", max_length=150)
    location = models.CharField("محل پروژه", max_length=255)
    start_date = models.DateField("تاریخ شروع")
    description = models.TextField("توضیحات", blank=True)
    is_active = models.BooleanField("فعال", default=True)
    members = models.ManyToManyField(
        settings.AUTH_USER_MODEL, through="UserProject", related_name="projects", blank=True
    )

    class Meta:
        db_table = "projects"
        ordering = ["-start_date", "-id"]

    def __str__(self) -> str:
        return self.name


class UserProject(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="project_links")
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="member_links")
    joined_at = models.DateTimeField("تاریخ عضویت", auto_now_add=True)

    class Meta:
        db_table = "user_projects"
        constraints = [models.UniqueConstraint(fields=["user", "project"], name="user_project_unique")]
        indexes = [models.Index(fields=["project"], name="user_project_project_idx")]
