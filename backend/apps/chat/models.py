"""گفتگو: اتاق‌های گروهی که مدیر می‌سازد و پیام خصوصی دونفره."""

from django.conf import settings
from django.db import models
from django.db.models import Q


class Conversation(models.Model):
    class Kind(models.TextChoices):
        ROOM = "room", "اتاق گفتگو"
        DIRECT = "direct", "پیام خصوصی"

    kind = models.CharField(max_length=10, choices=Kind.choices)
    title = models.CharField("نام اتاق", max_length=120, blank=True)
    # برای پیام خصوصی: "کوچک‌ترین-شناسه:بزرگ‌ترین-شناسه" تا بین دو نفر فقط یک گفتگو باشد
    direct_key = models.CharField(max_length=50, null=True, blank=True, unique=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    last_message_at = models.DateTimeField(null=True, blank=True)
    is_archived = models.BooleanField(default=False)
    members = models.ManyToManyField(settings.AUTH_USER_MODEL, through="ConversationMember", related_name="conversations")

    class Meta:
        db_table = "chat_conversations"
        constraints = [
            models.CheckConstraint(
                condition=Q(kind="room", direct_key__isnull=True) | Q(kind="direct", direct_key__isnull=False),
                name="chat_direct_key_only_for_direct",
            )
        ]

    def __str__(self) -> str:
        return self.title or f"گفتگو {self.pk}"


class ConversationMember(models.Model):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="member_links")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="chat_links")
    joined_at = models.DateTimeField(auto_now_add=True)
    last_read_message_id = models.BigIntegerField(default=0)

    class Meta:
        db_table = "chat_members"
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="chat_member_unique")]
        indexes = [models.Index(fields=["user"], name="chat_member_user_idx")]


class Message(models.Model):
    id = models.BigAutoField(primary_key=True)
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="chat_messages")
    body = models.TextField("متن", max_length=4000, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "chat_messages"
        ordering = ["id"]
        indexes = [models.Index(fields=["conversation", "id"], name="chat_message_conv_idx")]


class MessageAttachment(models.Model):
    """فایل پیوست پیام. فایل‌ها فقط از مسیر محافظت‌شده و برای اعضای گفتگو دانلود می‌شوند."""

    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField("فایل", max_length=255)
    original_name = models.CharField("نام فایل", max_length=255)
    mime = models.CharField("نوع", max_length=100)
    size = models.PositiveBigIntegerField("حجم")
    sha256 = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "chat_attachments"
        ordering = ["id"]
        indexes = [models.Index(fields=["message"], name="chat_attachment_message_idx")]

    @property
    def is_image(self) -> bool:
        return self.mime.startswith("image/")
