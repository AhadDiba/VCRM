from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models.functions import Lower

from apps.core.models import TimeStampedModel


class UserManager(BaseUserManager):
    use_in_migrations = True

    def get_by_natural_key(self, username):
        # نام کاربری بدون حساسیت به حروف بزرگ و کوچک
        return self.get(username__iexact=username)

    def create_user(self, username: str, password: str | None, **extra):
        if not username:
            raise ValueError("نام کاربری الزامی است.")
        user = self.model(username=username.strip(), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user


class User(AbstractBaseUser):
    class Theme(models.TextChoices):
        LIGHT = "light", "روشن"
        DARK = "dark", "تاریک"
        SYSTEM = "system", "مطابق سیستم"

    username = models.CharField("نام کاربری", max_length=64, unique=True)
    first_name = models.CharField("نام", max_length=100)
    last_name = models.CharField("نام خانوادگی", max_length=100)
    is_active = models.BooleanField("فعال", default=True)
    theme = models.CharField("تم", max_length=10, choices=Theme.choices, default=Theme.SYSTEM)
    created_at = models.DateTimeField("تاریخ ایجاد", auto_now_add=True)
    updated_at = models.DateTimeField("تاریخ به‌روزرسانی", auto_now=True)

    objects = UserManager()

    USERNAME_FIELD = "username"
    REQUIRED_FIELDS = ["first_name", "last_name"]

    class Meta:
        db_table = "users"
        ordering = ["first_name", "last_name"]
        constraints = [models.UniqueConstraint(Lower("username"), name="users_username_ci_unique")]

    def __str__(self) -> str:
        return self.full_name or self.username

    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    @property
    def is_staff(self) -> bool:  # برای سازگاری با کدهای Django؛ پنل admin جنگو استفاده نمی‌شود
        return False


class Role(TimeStampedModel):
    code = models.CharField("کد", max_length=50, unique=True)
    name_fa = models.CharField("نام", max_length=100)
    is_active = models.BooleanField("فعال", default=True)
    permissions = models.ManyToManyField("Permission", through="RolePermission", related_name="roles")

    class Meta:
        db_table = "roles"

    def __str__(self) -> str:
        return self.name_fa


class Permission(TimeStampedModel):
    code = models.CharField("کد", max_length=80, unique=True)
    name_fa = models.CharField("نام", max_length=150)
    module = models.CharField("ماژول", max_length=50)

    class Meta:
        db_table = "permissions"

    def __str__(self) -> str:
        return self.code


class RolePermission(models.Model):
    role = models.ForeignKey(Role, on_delete=models.CASCADE)
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE)

    class Meta:
        db_table = "role_permissions"
        constraints = [models.UniqueConstraint(fields=["role", "permission"], name="role_permission_unique")]


class UserRole(TimeStampedModel):
    """انتساب نقش به کاربر. project خالی = نقش سراسری؛ مقدار داشته باشد = محدود به همان پروژه."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="role_assignments")
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="assignments")
    project = models.ForeignKey(
        "projects.Project", on_delete=models.CASCADE, null=True, blank=True, related_name="role_assignments"
    )

    class Meta:
        db_table = "user_roles"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role", "project"], name="user_role_scoped_unique"
            ),
            models.UniqueConstraint(
                fields=["user", "role"],
                condition=models.Q(project__isnull=True),
                name="user_role_global_unique",
            ),
        ]
