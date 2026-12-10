"""پرداخت‌ها: مدیر ثبت می‌کند چه مبلغی، چه روزی و بابت چه به کدام کاربر داده شده است؛ کاربر پرداخت‌های خودش را می‌بیند."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.core.models import TimeStampedModel


class Payment(TimeStampedModel):
    class Method(models.TextChoices):
        CASH = "cash", "نقدی"
        TRANSFER = "transfer", "کارت به کارت / انتقال بانکی"
        CHEQUE = "cheque", "چک"
        OTHER = "other", "سایر"

    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="payments")
    amount = models.PositiveBigIntegerField("مبلغ (تومان)")
    paid_on = models.DateField("تاریخ پرداخت")
    reason = models.CharField("بابت", max_length=255)
    method = models.CharField("روش پرداخت", max_length=10, choices=Method.choices, default=Method.TRANSFER)
    project = models.ForeignKey(
        "projects.Project", on_delete=models.PROTECT, null=True, blank=True, related_name="payments"
    )
    note = models.TextField("توضیحات", blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")

    class Meta:
        db_table = "payments"
        ordering = ["-paid_on", "-id"]
        indexes = [
            models.Index(fields=["recipient", "paid_on"], name="payment_recipient_idx"),
            models.Index(fields=["project"], name="payment_project_idx"),
        ]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="payment_amount_positive")]

    def __str__(self) -> str:
        return f"{self.amount} → {self.recipient_id}"
