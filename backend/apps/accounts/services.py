"""منطق نوشتن برای کاربران و احراز هویت. هر عملیات حساس در تراکنش و همراه با Audit Log است."""

from __future__ import annotations

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from apps.audit.services import Actions, log_action
from apps.core.errors import ConflictError, DomainError, PermissionDeniedError

from .access import clear_grants_cache, is_super_admin
from .models import Permission, Role, RolePermission, User, UserRole
from .rbac import PERMISSIONS, ROLES, STANDARD, SUPER_ADMIN

# ---------------------------------------------------------------- RBAC sync


@transaction.atomic
def sync_rbac() -> None:
    """نقش‌ها و مجوزهای تعریف‌شده در rbac.py را Idempotent با دیتابیس همگام می‌کند."""
    perms = {}
    for p in PERMISSIONS:
        obj, _ = Permission.objects.update_or_create(
            code=p.code, defaults={"name_fa": p.name_fa, "module": p.module}
        )
        perms[p.code] = obj
    for r in ROLES:
        role, created = Role.objects.get_or_create(
            code=r.code, defaults={"name_fa": r.name_fa, "is_active": r.is_active}
        )
        if not created and role.name_fa != r.name_fa:
            role.name_fa = r.name_fa
            role.save(update_fields=["name_fa", "updated_at"])
        wanted = {perms[c].pk for c in r.permissions}
        current = set(RolePermission.objects.filter(role=role).values_list("permission_id", flat=True))
        RolePermission.objects.filter(role=role, permission_id__in=current - wanted).delete()
        RolePermission.objects.bulk_create(
            [RolePermission(role=role, permission_id=pid) for pid in wanted - current]
        )


# ---------------------------------------------------------------- Login


def _attempt_keys(username: str, ip: str | None) -> list[str]:
    keys = [f"login_fail:user:{username.lower()}"]
    if ip:
        keys.append(f"login_fail:ip:{ip}")
    return keys


def _is_locked(keys: list[str]) -> bool:
    limit = settings.LOGIN_MAX_ATTEMPTS
    # محدودیت IP چند برابر محدودیت نام کاربری است تا یک شبکه مشترک زود قفل نشود
    return any(
        (cache.get(k) or 0) >= (limit * 4 if ":ip:" in k else limit) for k in keys
    )


def _register_failure(keys: list[str]) -> None:
    for k in keys:
        if cache.add(k, 1, settings.LOGIN_LOCK_SECONDS):
            continue
        try:
            cache.incr(k)
        except ValueError:
            cache.set(k, 1, settings.LOGIN_LOCK_SECONDS)


def login_user(request, username: str, password: str) -> User:
    from apps.audit.services import _client_ip

    username = (username or "").strip()
    keys = _attempt_keys(username, _client_ip(request))
    if _is_locked(keys):
        raise DomainError(
            "به دلیل تلاش‌های ناموفق متعدد، ورود موقتاً مسدود شده است. چند دقیقه بعد دوباره تلاش کنید.",
            code="login_locked",
        )
    user = authenticate(request, username=username, password=password)
    if user is None:
        _register_failure(keys)
        log_action(Actions.LOGIN_FAILED, request=request, username_attempt=username[:64])
        raise DomainError("نام کاربری یا رمز عبور اشتباه است.", code="invalid_credentials")
    for k in keys:
        cache.delete(k)
    login(request, user)  # شناسه Session را عوض می‌کند (جلوگیری از Session Fixation)
    log_action(Actions.LOGIN, actor=user, target=user, request=request)
    return user


def logout_user(request) -> None:
    user = request.user
    if user.is_authenticated:
        log_action(Actions.LOGOUT, actor=user, target=user, request=request)
    logout(request)


def _validate_password(password: str, user: User | None = None) -> None:
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise DomainError(
            "رمز عبور معتبر نیست.", code="weak_password", fields={"password": _password_messages(exc)}
        ) from exc


def _password_messages(exc: DjangoValidationError) -> list[str]:
    mapping = {
        "password_too_short": "رمز عبور باید دست‌کم ۸ کاراکتر باشد.",
        "password_too_common": "این رمز عبور بیش از حد رایج است.",
        "password_entirely_numeric": "رمز عبور نمی‌تواند فقط عدد باشد.",
        "password_too_similar": "رمز عبور به اطلاعات کاربر بیش از حد شبیه است.",
    }
    return [mapping.get(e.code, "رمز عبور معتبر نیست.") for e in exc.error_list]


@transaction.atomic
def change_own_password(request, current_password: str, new_password: str) -> None:
    user = request.user
    if not user.check_password(current_password):
        raise DomainError(
            "رمز عبور فعلی اشتباه است.", code="wrong_password", fields={"current_password": ["رمز عبور فعلی اشتباه است."]}
        )
    _validate_password(new_password, user)
    user.set_password(new_password)
    user.save(update_fields=["password", "updated_at"])
    update_session_auth_hash(request, user)
    log_action(Actions.PASSWORD_CHANGED, actor=user, target=user, request=request)


# ---------------------------------------------------------------- Users


def _ensure_unique_username(username: str, exclude_id: int | None = None) -> None:
    qs = User.objects.filter(username__iexact=username)
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    if qs.exists():
        raise ConflictError(
            "این نام کاربری قبلاً ثبت شده است.", fields={"username": ["این نام کاربری قبلاً ثبت شده است."]}
        )


def _set_user_projects(user: User, project_ids: list[int]) -> None:
    from apps.projects.models import Project, UserProject

    ids = set(project_ids)
    found = set(Project.objects.filter(pk__in=ids).values_list("pk", flat=True))
    if found != ids:
        raise DomainError(
            "یک یا چند پروژه انتخاب‌شده وجود ندارد.", fields={"project_ids": ["پروژه نامعتبر است."]}
        )
    current = set(UserProject.objects.filter(user=user).values_list("project_id", flat=True))
    UserProject.objects.filter(user=user, project_id__in=current - ids).delete()
    UserProject.objects.bulk_create([UserProject(user=user, project_id=d) for d in ids - current])


@transaction.atomic
def create_user(
    *, actor, request, username: str, password: str, first_name: str, last_name: str,
    project_ids: list[int], is_active: bool = True,
) -> User:
    username = username.strip()
    _ensure_unique_username(username)
    candidate = User(username=username, first_name=first_name, last_name=last_name)
    _validate_password(password, candidate)
    user = User.objects.create_user(
        username=username, password=password, first_name=first_name, last_name=last_name, is_active=is_active
    )
    standard = Role.objects.get(code=STANDARD)
    UserRole.objects.create(user=user, role=standard)
    _set_user_projects(user, project_ids)
    log_action(
        Actions.USER_CREATED, actor=actor, target=user, request=request,
        username=user.username, project_ids=sorted(project_ids),
    )
    return user


@transaction.atomic
def update_user(*, actor, request, user: User, data: dict) -> User:
    user = User.objects.select_for_update().get(pk=user.pk)
    changed: dict = {}
    if "username" in data and data["username"].strip() != user.username:
        new_username = data["username"].strip()
        _ensure_unique_username(new_username, exclude_id=user.pk)
        changed["username"] = [user.username, new_username]
        user.username = new_username
    for field in ("first_name", "last_name"):
        if field in data and data[field] != getattr(user, field):
            changed[field] = [getattr(user, field), data[field]]
            setattr(user, field, data[field])
    if changed:
        user.save()
    if "project_ids" in data:
        before = sorted(user.projects.values_list("pk", flat=True))
        _set_user_projects(user, data["project_ids"])
        after = sorted(set(data["project_ids"]))
        if before != after:
            log_action(
                Actions.USER_PROJECTS_SET, actor=actor, target=user, request=request, before=before, after=after
            )
    if changed:
        log_action(Actions.USER_UPDATED, actor=actor, target=user, request=request, changes=changed)
    return user


@transaction.atomic
def set_user_password(*, actor, request, user: User, password: str) -> None:
    _validate_password(password, user)
    user.set_password(password)
    user.save(update_fields=["password", "updated_at"])
    _end_user_sessions(user)
    log_action(Actions.USER_PASSWORD_SET, actor=actor, target=user, request=request)


@transaction.atomic
def set_user_active(*, actor, request, user: User, active: bool) -> User:
    if not active and user.pk == actor.pk:
        raise PermissionDeniedError("نمی‌توانید حساب خودتان را غیرفعال کنید.", code="self_deactivate")
    if not active and is_super_admin(user) and _active_super_admin_count() <= 1:
        raise ConflictError("آخرین مدیر کل فعال را نمی‌توان غیرفعال کرد.", code="last_super_admin")
    if user.is_active == active:
        return user
    user.is_active = active
    user.save(update_fields=["is_active", "updated_at"])
    clear_grants_cache(user)
    if not active:
        _end_user_sessions(user)
    log_action(
        Actions.USER_ACTIVATED if active else Actions.USER_DEACTIVATED, actor=actor, target=user, request=request
    )
    return user


def _active_super_admin_count() -> int:
    return (
        UserRole.objects.filter(role__code=SUPER_ADMIN, project__isnull=True, user__is_active=True)
        .values("user_id").distinct().count()
    )


def _end_user_sessions(user: User) -> None:
    """همه Sessionهای فعال کاربر را باطل می‌کند (پس از تغییر رمز توسط مدیر یا غیرفعال‌سازی)."""
    from django.contrib.sessions.models import Session
    from django.utils import timezone

    for session in Session.objects.filter(expire_date__gt=timezone.now()).iterator():
        if session.get_decoded().get("_auth_user_id") == str(user.pk):
            session.delete()


# ---------------------------------------------------------------- Bootstrap


@transaction.atomic
def ensure_initial_super_admin(username: str, password: str, first_name: str = "مدیر", last_name: str = "سیستم") -> User | None:
    """Super Admin اولیه را فقط وقتی هیچ مدیر کلی وجود ندارد می‌سازد. اجرای مجدد اثری ندارد."""
    if UserRole.objects.filter(role__code=SUPER_ADMIN, project__isnull=True).exists():
        return None
    if not username or not password:
        raise DomainError("نام کاربری و رمز عبور مدیر اولیه تعریف نشده است.")
    if User.objects.filter(username__iexact=username).exists():
        raise ConflictError("کاربری با این نام کاربری وجود دارد ولی مدیر کل نیست.")
    candidate = User(username=username, first_name=first_name, last_name=last_name)
    _validate_password(password, candidate)
    user = User.objects.create_user(username=username, password=password, first_name=first_name, last_name=last_name)
    UserRole.objects.create(user=user, role=Role.objects.get(code=SUPER_ADMIN))
    log_action(Actions.USER_CREATED, target=user, username=user.username, bootstrap=True)
    return user
