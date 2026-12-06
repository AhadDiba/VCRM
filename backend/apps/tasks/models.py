"""مدل‌های تسک. گزارش کار و تاریخچه وضعیت فقط درج می‌پذیرند و هرگز ویرایش یا حذف نمی‌شوند."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.core.models import TimeStampedModel


class Task(TimeStampedModel):
    class Status(models.TextChoices):
        NEW = "new", "جدید"
        IN_PROGRESS = "in_progress", "در حال انجام"
        DONE_BY_USER = "done_by_user", "انجام‌شده توسط کاربر"
        APPROVED = "approved", "تأییدشده"
        RETURNED = "returned", "برگشت برای اصلاح"

    class Priority(models.TextChoices):
        LOW = "low", "کم"
        MEDIUM = "medium", "متوسط"
        HIGH = "high", "زیاد"
        URGENT = "urgent", "فوری"

    class AssignmentType(models.TextChoices):
        PROJECT = "project", "کل پروژه"
        USERS = "users", "افراد مشخص"

    title = models.CharField("عنوان", max_length=200)
    description = models.TextField("توضیحات", blank=True)
    project = models.ForeignKey("projects.Project", on_delete=models.PROTECT, related_name="tasks")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_tasks")
    assignment_type = models.CharField("نوع تخصیص", max_length=12, choices=AssignmentType.choices)
    priority = models.CharField("اولویت", max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    status = models.CharField("وضعیت", max_length=16, choices=Status.choices, default=Status.NEW)
    due_at = models.DateTimeField("مهلت", null=True, blank=True)
    progress = models.PositiveSmallIntegerField("پیشرفت", default=0)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    approved_at = models.DateTimeField("زمان تأیید", null=True, blank=True)
    archived_at = models.DateTimeField("زمان بایگانی", null=True, blank=True)
    assignees = models.ManyToManyField(
        settings.AUTH_USER_MODEL, through="TaskAssignee", related_name="assigned_tasks", blank=True
    )

    class Meta:
        db_table = "tasks"
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["status", "due_at"], name="task_status_due_idx"),
            models.Index(fields=["project", "status"], name="task_project_status_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(progress__lte=100), name="task_progress_max_100"),
        ]

    def __str__(self) -> str:
        return self.title


PRIORITY_RANK = {Task.Priority.LOW: 1, Task.Priority.MEDIUM: 2, Task.Priority.HIGH: 3, Task.Priority.URGENT: 4}


class TaskAssignee(models.Model):
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="assignee_links")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="task_links")
    assigned_at = models.DateTimeField("زمان تخصیص", auto_now_add=True)

    class Meta:
        db_table = "task_assignees"
        constraints = [models.UniqueConstraint(fields=["task", "user"], name="task_assignee_unique")]
        indexes = [models.Index(fields=["user"], name="task_assignee_user_idx")]


class AppendOnlyModel(models.Model):
    """رکوردی که پس از ثبت قابل ویرایش یا حذف نیست."""

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if self.pk is not None:
            raise RuntimeError(f"رکورد {self._meta.verbose_name} قابل ویرایش نیست.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise RuntimeError(f"رکورد {self._meta.verbose_name} قابل حذف نیست.")


class TaskReport(AppendOnlyModel):
    task = models.ForeignKey(Task, on_delete=models.PROTECT, related_name="reports")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="task_reports")
    body = models.TextField("متن گزارش")
    work_date = models.DateField("تاریخ کار")
    created_at = models.DateTimeField("زمان ثبت", auto_now_add=True)

    class Meta:
        db_table = "task_reports"
        verbose_name = "گزارش کار"
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["task", "created_at"], name="task_report_task_idx")]


class TaskAttachment(AppendOnlyModel):
    task = models.ForeignKey(Task, on_delete=models.PROTECT, related_name="attachments")
    report = models.ForeignKey(
        TaskReport, on_delete=models.PROTECT, null=True, blank=True, related_name="attachments"
    )
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    file = models.FileField("فایل", max_length=255)
    original_name = models.CharField("نام فایل", max_length=255)
    mime = models.CharField("نوع", max_length=100)
    size = models.PositiveBigIntegerField("حجم")
    sha256 = models.CharField(max_length=64)
    created_at = models.DateTimeField("زمان بارگذاری", auto_now_add=True)

    class Meta:
        db_table = "task_attachments"
        verbose_name = "پیوست تسک"
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["task"], name="task_attachment_task_idx")]


class TaskStatusHistory(AppendOnlyModel):
    task = models.ForeignKey(Task, on_delete=models.PROTECT, related_name="status_history")
    from_status = models.CharField("وضعیت قبلی", max_length=16, blank=True)
    to_status = models.CharField("وضعیت جدید", max_length=16)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    note = models.TextField("توضیح", blank=True)
    created_at = models.DateTimeField("زمان", auto_now_add=True)

    class Meta:
        db_table = "task_status_history"
        verbose_name = "تاریخچه وضعیت تسک"
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["task", "created_at"], name="task_history_task_idx")]
