"""تعریف مرکزی نقش‌ها و مجوزها.

این فهرست منبع حقیقت است؛ sync_rbac() پس از هر Migration آن را با دیتابیس همگام می‌کند.
برای ماژول جدید کافی است مجوزهایش اینجا اضافه شود.
"""

from dataclasses import dataclass

SUPER_ADMIN = "super_admin"
PROJECT_ADMIN = "project_admin"
STANDARD = "standard"


@dataclass(frozen=True)
class PermissionDef:
    code: str
    name_fa: str
    module: str


PERMISSIONS: list[PermissionDef] = [
    PermissionDef("user.view", "مشاهده کاربران", "users"),
    PermissionDef("user.manage", "مدیریت کاربران", "users"),
    PermissionDef("project.view", "مشاهده پروژه", "projects"),
    PermissionDef("project.manage", "مدیریت پروژه‌ها", "projects"),
    PermissionDef("announcement.manage", "مدیریت اعلانات عمومی", "announcements"),
    PermissionDef("task.view", "مشاهده تسک", "tasks"),
    PermissionDef("task.create", "ایجاد تسک", "tasks"),
    PermissionDef("task.assign", "تخصیص تسک", "tasks"),
    PermissionDef("task.report", "ثبت گزارش کار", "tasks"),
    PermissionDef("task.approve", "تأیید یا برگشت تسک", "tasks"),
    PermissionDef("tool.manage", "مدیریت ابزارها", "tools"),
    PermissionDef("delivery.manage", "مدیریت کالاهای تحویلی", "deliveries"),
    PermissionDef("finance.manage", "مدیریت مالی و پرداخت‌ها", "finance"),
    PermissionDef("chat.with_admin", "چت با مدیر", "chat"),
    PermissionDef("chat.with_users", "چت با کاربران", "chat"),
    PermissionDef("report.view", "مشاهده گزارش‌ها", "reports"),
    PermissionDef("audit.view", "مشاهده گزارش رویدادها", "system"),
    PermissionDef("backup.manage", "مدیریت بکاپ و ریستور", "system"),
    PermissionDef("update.manage", "مدیریت آپدیت", "system"),
    PermissionDef("settings.manage", "مدیریت تنظیمات", "system"),
]

PERMISSION_CODES = {p.code for p in PERMISSIONS}


@dataclass(frozen=True)
class RoleDef:
    code: str
    name_fa: str
    is_active: bool
    permissions: tuple[str, ...]


ROLES: list[RoleDef] = [
    RoleDef(SUPER_ADMIN, "مدیر کل", True, tuple(sorted(PERMISSION_CODES))),
    # در نسخه اول غیرفعال است؛ ساختار آن از حالا آماده است
    RoleDef(
        PROJECT_ADMIN,
        "مدیر پروژه",
        False,
        (
            "project.view",
            "user.view",
            "task.view",
            "task.create",
            "task.assign",
            "task.report",
            "task.approve",
            "chat.with_admin",
            "report.view",
        ),
    ),
    RoleDef(STANDARD, "کاربر عادی", True, ("project.view", "task.view", "task.report", "chat.with_admin")),
]
