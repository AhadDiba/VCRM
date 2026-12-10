"""ثبت رویداد در Audit Log. کلیدهای حساس (رمز، توکن، ...) پیش از ذخیره حذف می‌شوند."""

from typing import Any

from apps.core.logging import is_sensitive_key

from .models import AuditLog


class Actions:
    LOGIN = "auth.login"
    LOGIN_FAILED = "auth.login_failed"
    LOGOUT = "auth.logout"
    PASSWORD_CHANGED = "auth.password_changed"
    USER_CREATED = "user.created"
    USER_UPDATED = "user.updated"
    USER_PASSWORD_SET = "user.password_set"
    USER_ACTIVATED = "user.activated"
    USER_DEACTIVATED = "user.deactivated"
    USER_PROJECTS_SET = "user.projects_set"
    PROJECT_CREATED = "project.created"
    PROJECT_UPDATED = "project.updated"
    PROJECT_MEMBERS_SET = "project.members_set"
    ANNOUNCEMENT_CREATED = "announcement.created"
    ANNOUNCEMENT_UPDATED = "announcement.updated"
    ANNOUNCEMENT_DELETED = "announcement.deleted"
    TASK_CREATED = "task.created"
    TASK_UPDATED = "task.updated"
    TASK_STATUS_CHANGED = "task.status_changed"
    TASK_PROGRESS_UPDATED = "task.progress_updated"
    TASK_REPORTED = "task.reported"
    TASK_ATTACHMENT_ADDED = "task.attachment_added"
    TASK_ARCHIVED = "task.archived"
    CHAT_ROOM_CREATED = "chat.room_created"
    CHAT_ROOM_UPDATED = "chat.room_updated"
    CHAT_ROOM_ARCHIVED = "chat.room_archived"
    TOOL_CREATED = "tool.created"
    TOOL_UPDATED = "tool.updated"
    TOOL_HANDED_OVER = "tool.handed_over"
    TOOL_RETURNED = "tool.returned"
    DELIVERY_CREATED = "delivery.created"
    DELIVERY_UPDATED = "delivery.updated"
    DELIVERY_DELETED = "delivery.deleted"
    DELIVERY_CONFIRMED = "delivery.confirmed"
    DELIVERY_REJECTED = "delivery.rejected"
    PAYMENT_CREATED = "payment.created"
    PAYMENT_UPDATED = "payment.updated"
    PAYMENT_DELETED = "payment.deleted"


ACTION_LABELS_FA = {
    Actions.LOGIN: "ورود به سیستم",
    Actions.LOGIN_FAILED: "تلاش ناموفق برای ورود",
    Actions.LOGOUT: "خروج از سیستم",
    Actions.PASSWORD_CHANGED: "تغییر رمز عبور",
    Actions.USER_CREATED: "ایجاد کاربر",
    Actions.USER_UPDATED: "ویرایش کاربر",
    Actions.USER_PASSWORD_SET: "تعیین رمز عبور کاربر",
    Actions.USER_ACTIVATED: "فعال‌سازی کاربر",
    Actions.USER_DEACTIVATED: "غیرفعال‌سازی کاربر",
    Actions.USER_PROJECTS_SET: "تغییر پروژه‌های کاربر",
    Actions.PROJECT_CREATED: "ایجاد پروژه",
    Actions.PROJECT_UPDATED: "ویرایش پروژه",
    Actions.PROJECT_MEMBERS_SET: "تغییر اعضای پروژه",
    Actions.ANNOUNCEMENT_CREATED: "ایجاد اعلان عمومی",
    Actions.ANNOUNCEMENT_UPDATED: "ویرایش اعلان عمومی",
    Actions.ANNOUNCEMENT_DELETED: "حذف اعلان عمومی",
    Actions.TASK_CREATED: "ایجاد تسک",
    Actions.TASK_UPDATED: "ویرایش تسک",
    Actions.TASK_STATUS_CHANGED: "تغییر وضعیت تسک",
    Actions.TASK_PROGRESS_UPDATED: "به‌روزرسانی پیشرفت تسک",
    Actions.TASK_REPORTED: "ثبت گزارش کار",
    Actions.TASK_ATTACHMENT_ADDED: "افزودن پیوست به تسک",
    Actions.TASK_ARCHIVED: "بایگانی تسک",
    Actions.CHAT_ROOM_CREATED: "ایجاد اتاق گفتگو",
    Actions.CHAT_ROOM_UPDATED: "تغییر اتاق گفتگو",
    Actions.CHAT_ROOM_ARCHIVED: "بایگانی اتاق گفتگو",
    Actions.TOOL_CREATED: "تعریف ابزار",
    Actions.TOOL_UPDATED: "ویرایش ابزار",
    Actions.TOOL_HANDED_OVER: "تحویل ابزار",
    Actions.TOOL_RETURNED: "بازگشت ابزار",
    Actions.DELIVERY_CREATED: "ثبت تحویل کالا",
    Actions.DELIVERY_UPDATED: "ویرایش تحویل کالا",
    Actions.DELIVERY_DELETED: "حذف تحویل کالا",
    Actions.DELIVERY_CONFIRMED: "تأیید دریافت کالا",
    Actions.DELIVERY_REJECTED: "اعلام عدم دریافت کالا",
    Actions.PAYMENT_CREATED: "ثبت پرداخت",
    Actions.PAYMENT_UPDATED: "ویرایش پرداخت",
    Actions.PAYMENT_DELETED: "حذف پرداخت",
}


def _client_ip(request) -> str | None:
    if request is None:
        return None
    # Nginx آدرس واقعی کاربر را در X-Forwarded-For می‌گذارد (مقدار ارسالی کاربر بازنویسی می‌شود)
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    ip = forwarded.split(",")[0].strip() if forwarded else request.META.get("REMOTE_ADDR")
    return ip or None


def _clean(metadata: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    for key, value in metadata.items():
        if is_sensitive_key(str(key)):
            continue
        if isinstance(value, dict):
            value = _clean(value)
        cleaned[key] = value
    return cleaned


def log_action(
    action: str,
    *,
    actor=None,
    target=None,
    target_type: str = "",
    target_id: str | int = "",
    request=None,
    **metadata: Any,
) -> AuditLog:
    if target is not None:
        target_type = target_type or target._meta.label_lower
        target_id = target_id or target.pk
    user_agent = (request.META.get("HTTP_USER_AGENT", "") if request is not None else "")[:255]
    actor_obj = actor if getattr(actor, "is_authenticated", False) else None
    return AuditLog.objects.create(
        actor=actor_obj,
        actor_username=getattr(actor_obj, "username", "") or metadata.pop("username_attempt", ""),
        action=action,
        target_type=target_type,
        target_id=str(target_id) if target_id != "" else "",
        ip=_client_ip(request),
        user_agent=user_agent,
        metadata=_clean(metadata),
    )
