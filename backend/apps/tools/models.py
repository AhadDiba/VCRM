"""ابزارها و تاریخچه تحویل و بازگشت آن‌ها. هر ابزار در هر لحظه حداکثر یک تحویل باز دارد."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.core.models import TimeStampedModel


class Tool(TimeStampedModel):
    name = models.CharField("نام ابزار", max_length=150)
    serial = models.CharField("کد یا شماره سریال", max_length=100, blank=True)
    description = models.TextField("توضیحات", blank=True)
    is_active = models.BooleanField("فعال", default=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")

    class Meta:
        db_table = "tools"
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(fields=["serial"], condition=~Q(serial=""), name="tool_serial_unique"),
        ]

    def __str__(self) -> str:
        return self.name


class ToolHandover(models.Model):
    tool = models.ForeignKey(Tool, on_delete=models.PROTECT, related_name="handovers")
    holder = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="tool_handovers")
    project = models.ForeignKey("projects.Project", on_delete=models.PROTECT, related_name="tool_handovers")
    handed_on = models.DateField("تاریخ تحویل")
    handed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    note = models.TextField("توضیح تحویل", blank=True)
    returned_on = models.DateField("تاریخ بازگشت", null=True, blank=True)
    returned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    return_note = models.TextField("توضیح بازگشت", blank=True)
    created_at = models.DateTimeField("زمان ثبت", auto_now_add=True)

    class Meta:
        db_table = "tool_handovers"
        ordering = ["-handed_on", "-id"]
        constraints = [
            models.UniqueConstraint(fields=["tool"], condition=Q(returned_on__isnull=True), name="tool_one_open_handover"),
        ]
        indexes = [
            models.Index(fields=["holder", "returned_on"], name="tool_handover_holder_idx"),
            models.Index(fields=["project", "returned_on"], name="tool_handover_project_idx"),
        ]

    @property
    def is_open(self) -> bool:
        return self.returned_on is None
