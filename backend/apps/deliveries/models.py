"""کالاهای تحویلی: مدیر ثبت می‌کند که چه کالایی به چه کسی تحویل شده و تحویل‌گیرنده دریافت را تأیید می‌کند."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.core.models import TimeStampedModel


class Delivery(TimeStampedModel):
    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار تأیید"
        CONFIRMED = "confirmed", "دریافت تأیید شد"
        REJECTED = "rejected", "دریافت نشده"

    item_name = models.CharField("نام کالا", max_length=200)
    quantity = models.DecimalField("مقدار", max_digits=12, decimal_places=2)
    unit = models.CharField("واحد", max_length=30, default="عدد")
    description = models.TextField("توضیحات", blank=True)
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="deliveries")
    project = models.ForeignKey(
        "projects.Project", on_delete=models.PROTECT, null=True, blank=True, related_name="deliveries"
    )
    delivered_on = models.DateField("تاریخ تحویل")
    delivered_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    status = models.CharField("وضعیت", max_length=10, choices=Status.choices, default=Status.PENDING)
    responded_at = models.DateTimeField("زمان پاسخ تحویل‌گیرنده", null=True, blank=True)
    response_note = models.TextField("توضیح تحویل‌گیرنده", blank=True)

    class Meta:
        db_table = "deliveries"
        ordering = ["-delivered_on", "-id"]
        indexes = [
            models.Index(fields=["recipient", "status"], name="delivery_recipient_idx"),
            models.Index(fields=["project"], name="delivery_project_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gt=0), name="delivery_quantity_positive"),
        ]

    def __str__(self) -> str:
        return self.item_name
