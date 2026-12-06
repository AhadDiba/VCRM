"""بررسی مجوزها. همه بررسی‌ها در Backend انجام می‌شود؛ Frontend فقط برای نمایش از آن‌ها استفاده می‌کند."""

from __future__ import annotations

from collections import defaultdict

from rest_framework.permissions import BasePermission

from .models import UserRole
from .rbac import SUPER_ADMIN

ALL = None  # دامنه سراسری


class Grants:
    """مجوزهای یک کاربر: code -> مجموعه پروژه‌ها (None یعنی همه)."""

    def __init__(self, scopes: dict[str, set[int | None]], is_super_admin: bool):
        self._scopes = scopes
        self.is_super_admin = is_super_admin

    def has(self, code: str, project_id: int | None = None) -> bool:
        scopes = self._scopes.get(code)
        if not scopes:
            return False
        if ALL in scopes:
            return True
        return project_id is not None and project_id in scopes

    def has_any_scope(self, code: str) -> bool:
        return bool(self._scopes.get(code))

    def projects_for(self, code: str) -> set[int] | None:
        """None = همه پروژه‌ها؛ مجموعه خالی = هیچ‌کدام."""
        scopes = self._scopes.get(code, set())
        if ALL in scopes:
            return None
        return {s for s in scopes if s is not None}

    def as_dict(self) -> dict[str, list[int] | str]:
        return {
            code: ("all" if ALL in scopes else sorted(s for s in scopes if s is not None))
            for code, scopes in self._scopes.items()
        }


def get_grants(user) -> Grants:
    if not getattr(user, "is_authenticated", False) or not user.is_active:
        return Grants({}, False)
    cached = getattr(user, "_crm_grants", None)
    if cached is not None:
        return cached
    scopes: dict[str, set[int | None]] = defaultdict(set)
    super_admin = False
    rows = UserRole.objects.filter(user=user, role__is_active=True).values_list(
        "role__code", "project_id", "role__permissions__code"
    )
    for role_code, project_id, perm_code in rows:
        if role_code == SUPER_ADMIN and project_id is None:
            super_admin = True
        if perm_code:
            scopes[perm_code].add(project_id)
    grants = Grants(dict(scopes), super_admin)
    user._crm_grants = grants
    return grants


def clear_grants_cache(user) -> None:
    if hasattr(user, "_crm_grants"):
        del user._crm_grants


def can(user, code: str, project_id: int | None = None) -> bool:
    return get_grants(user).has(code, project_id)


def is_super_admin(user) -> bool:
    return get_grants(user).is_super_admin


def require(code: str) -> type[BasePermission]:
    """کلاس مجوز DRF: کاربر باید این مجوز را دست‌کم در یک دامنه داشته باشد.

    بررسی دامنه دقیق (پروژه شیء) در سرویس‌ها و Selectorها انجام می‌شود.
    """

    class _Require(BasePermission):
        message = "شما مجوز انجام این عملیات را ندارید."

        def has_permission(self, request, view):
            return get_grants(request.user).has_any_scope(code)

    _Require.__name__ = f"Require_{code.replace('.', '_')}"
    return _Require


def require_global(code: str) -> type[BasePermission]:
    """کلاس مجوز DRF: کاربر باید این مجوز را در دامنه سراسری داشته باشد."""

    class _RequireGlobal(BasePermission):
        message = "شما مجوز انجام این عملیات را ندارید."

        def has_permission(self, request, view):
            return get_grants(request.user).has(code)

    _RequireGlobal.__name__ = f"RequireGlobal_{code.replace('.', '_')}"
    return _RequireGlobal
