from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from apps.core.pagination import StandardPagination

from . import services
from .access import require, require_global
from .selectors import users_list
from .serializers import (
    ChangePasswordSerializer,
    LoginSerializer,
    MeSerializer,
    SetPasswordSerializer,
    ThemeSerializer,
    UserCreateSerializer,
    UserListSerializer,
    UserUpdateSerializer,
)


def _enforce_csrf(django_request) -> None:
    from rest_framework.authentication import CSRFCheck

    from apps.core.errors import PermissionDeniedError

    check = CSRFCheck(lambda r: None)
    check.process_request(django_request)
    if check.process_view(django_request, None, (), {}) is not None:
        raise PermissionDeniedError(
            "نشست امنیتی منقضی شده است. صفحه را دوباره بارگذاری کنید.", code="csrf_failed"
        )


class LoginThrottle(AnonRateThrottle):
    """محدودیت کلی ورود برای هر IP. قفل هر نام کاربری جداگانه در services.login_user اعمال می‌شود.
    در سازمانی که همه پشت یک IP هستند، با LOGIN_RATE_PER_IP بیشترش کنید."""

    def get_rate(self):
        from django.conf import settings

        return settings.LOGIN_RATE_PER_IP


class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LoginThrottle]

    def post(self, request):
        # CSRF برای ورود هم بررسی می‌شود: Frontend ابتدا auth/csrf را صدا می‌زند
        _enforce_csrf(request._request)
        ser = LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = services.login_user(request._request, ser.validated_data["username"], ser.validated_data["password"])
        return Response(MeSerializer(user).data)


class LogoutView(APIView):
    def post(self, request):
        services.logout_user(request._request)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(ensure_csrf_cookie, name="get")
class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(MeSerializer(request.user).data)


class ThemeView(APIView):
    def put(self, request):
        ser = ThemeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        request.user.theme = ser.validated_data["theme"]
        request.user.save(update_fields=["theme", "updated_at"])
        return Response({"theme": request.user.theme})


class ChangePasswordView(APIView):
    def post(self, request):
        ser = ChangePasswordSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.change_own_password(
            request._request, ser.validated_data["current_password"], ser.validated_data["new_password"]
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


def _bool_param(value):
    if value in ("true", "1"):
        return True
    if value in ("false", "0"):
        return False
    return None


def _int_param(value):
    try:
        return int(value) if value else None
    except ValueError:
        return None


class UserListCreateView(APIView):
    def get_permissions(self):
        code = "user.view" if self.request.method == "GET" else "user.manage"
        return [IsAuthenticated(), require_global(code)()]

    def get(self, request):
        qs = users_list(
            search=request.query_params.get("search", "").strip(),
            project_id=_int_param(request.query_params.get("project")),
            is_active=_bool_param(request.query_params.get("is_active")),
        )
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(UserListSerializer(page, many=True).data)

    def post(self, request):
        ser = UserCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = services.create_user(actor=request.user, request=request._request, **ser.validated_data)
        return Response(UserListSerializer(users_list().get(pk=user.pk)).data, status=status.HTTP_201_CREATED)


class UserDetailView(APIView):
    def get_permissions(self):
        code = "user.view" if self.request.method == "GET" else "user.manage"
        return [IsAuthenticated(), require_global(code)()]

    def get(self, request, pk):
        return Response(UserListSerializer(get_object_or_404(users_list(), pk=pk)).data)

    def patch(self, request, pk):
        user = get_object_or_404(users_list(), pk=pk)
        ser = UserUpdateSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        services.update_user(actor=request.user, request=request._request, user=user, data=ser.validated_data)
        return Response(UserListSerializer(users_list().get(pk=pk)).data)


class UserSetPasswordView(APIView):
    permission_classes = [IsAuthenticated, require_global("user.manage")]

    def post(self, request, pk):
        user = get_object_or_404(users_list(), pk=pk)
        ser = SetPasswordSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.set_user_password(
            actor=request.user, request=request._request, user=user, password=ser.validated_data["password"]
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserActivationView(APIView):
    permission_classes = [IsAuthenticated, require_global("user.manage")]
    active = True

    def post(self, request, pk):
        user = get_object_or_404(users_list(), pk=pk)
        services.set_user_active(actor=request.user, request=request._request, user=user, active=self.active)
        return Response(UserListSerializer(users_list().get(pk=pk)).data)


class UserPerformanceView(APIView):
    """خلاصه عملکرد کاربر: ورودها و شاخص‌های تسک‌هایی که مسئول آن‌هاست."""

    permission_classes = [IsAuthenticated, require("report.view")]

    def get(self, request, pk):
        from apps.audit.models import AuditLog
        from apps.tasks.models import Task, TaskReport
        from apps.tasks.selectors import overdue_q, responsible_for

        user = get_object_or_404(users_list(), pk=pk)
        tasks = Task.objects.filter(archived_at__isnull=True).filter(
            pk__in=Task.objects.filter(responsible_for(user.pk)).values("pk")
        )
        return Response(
            {
                "user": UserListSerializer(user).data,
                "login_count_30d": AuditLog.objects.filter(
                    actor=user, action="auth.login", created_at__gte=_days_ago(30)
                ).count(),
                "tasks_open": tasks.exclude(status=Task.Status.APPROVED).count(),
                "tasks_approved": tasks.filter(status=Task.Status.APPROVED).count(),
                "tasks_overdue": tasks.filter(overdue_q()).count(),
                "reports_30d": TaskReport.objects.filter(author=user, created_at__gte=_days_ago(30)).count(),
            }
        )


def _days_ago(days: int):
    from datetime import timedelta

    from django.utils import timezone

    return timezone.now() - timedelta(days=days)
