from decimal import Decimal

from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import can
from apps.accounts.models import User
from apps.core.errors import DomainError, PermissionDeniedError
from apps.core.pagination import StandardPagination
from apps.projects.models import Project

from . import services
from .models import Delivery


class PersonSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    full_name = serializers.CharField()


class ProjectBriefSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()


class DeliverySerializer(serializers.ModelSerializer):
    recipient = PersonSerializer(read_only=True)
    delivered_by = PersonSerializer(read_only=True)
    project = ProjectBriefSerializer(read_only=True, allow_null=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=False, normalize_output=True)

    class Meta:
        model = Delivery
        fields = [
            "id", "item_name", "quantity", "unit", "description", "recipient", "project",
            "delivered_on", "delivered_by", "status", "status_label", "responded_at", "response_note",
            "created_at", "updated_at",
        ]


class DeliveryWriteSerializer(serializers.Serializer):
    item_name = serializers.CharField(max_length=200)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    unit = serializers.CharField(max_length=30, required=False, default="عدد")
    description = serializers.CharField(allow_blank=True, required=False, default="")
    recipient_id = serializers.IntegerField()
    project_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    delivered_on = serializers.DateField(required=False, allow_null=True, default=None)

    def validate(self, attrs):
        if "recipient_id" in attrs:
            recipient = User.objects.filter(pk=attrs.pop("recipient_id")).first()
            if recipient is None:
                raise DomainError("تحویل‌گیرنده وجود ندارد.", fields={"recipient_id": ["کاربر نامعتبر است."]})
            attrs["recipient"] = recipient
        if "project_id" in attrs:
            project_id = attrs.pop("project_id")
            project = Project.objects.filter(pk=project_id).first() if project_id else None
            if project_id and project is None:
                raise DomainError("پروژه انتخاب‌شده وجود ندارد.", fields={"project_id": ["پروژه نامعتبر است."]})
            attrs["project"] = project
        return attrs


class RespondSerializer(serializers.Serializer):
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)


def _base():
    return Delivery.objects.select_related("recipient", "delivered_by", "project")


def _visible(user):
    """مدیر کالاها همه را می‌بیند؛ بقیه فقط کالاهایی که تحویل خودشان شده است."""
    return _base() if can(user, "delivery.manage") else _base().filter(recipient=user)


def _require_manage(user):
    if not can(user, "delivery.manage"):
        raise PermissionDeniedError("شما مجوز انجام این عملیات را ندارید.")


class DeliveryListCreateView(APIView):
    """فیلترها: q، status، project، recipient، scope=mine (برای مدیر: فقط کالاهای خودش)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        p = request.query_params
        qs = _visible(request.user)
        if p.get("scope") == "mine":
            qs = qs.filter(recipient=request.user)
        if q := p.get("q", "").strip():
            qs = qs.filter(Q(item_name__icontains=q) | Q(description__icontains=q))
        if (st := p.get("status")) in Delivery.Status.values:
            qs = qs.filter(status=st)
        try:
            if project := p.get("project"):
                qs = qs.filter(project_id=int(project))
            if recipient := p.get("recipient"):
                qs = qs.filter(recipient_id=int(recipient))
        except ValueError as exc:
            raise DomainError("پارامتر فیلتر نامعتبر است.") from exc
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(DeliverySerializer(page, many=True).data)

    def post(self, request):
        _require_manage(request.user)
        ser = DeliveryWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        delivery = services.create_delivery(actor=request.user, request=request._request, **ser.validated_data)
        return Response(DeliverySerializer(_base().get(pk=delivery.pk)).data, status=status.HTTP_201_CREATED)


class DeliveryDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        return Response(DeliverySerializer(get_object_or_404(_visible(request.user), pk=pk)).data)

    def patch(self, request, pk):
        _require_manage(request.user)
        delivery = get_object_or_404(Delivery, pk=pk)
        ser = DeliveryWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        services.update_delivery(actor=request.user, request=request._request, delivery=delivery, data=ser.validated_data)
        return Response(DeliverySerializer(_base().get(pk=pk)).data)

    def delete(self, request, pk):
        _require_manage(request.user)
        delivery = get_object_or_404(Delivery, pk=pk)
        services.delete_delivery(actor=request.user, request=request._request, delivery=delivery)
        return Response(status=status.HTTP_204_NO_CONTENT)


class _RespondView(APIView):
    permission_classes = [IsAuthenticated]
    confirm = True

    def post(self, request, pk):
        delivery = get_object_or_404(_visible(request.user), pk=pk)
        ser = RespondSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.respond(
            actor=request.user, request=request._request, delivery=delivery,
            confirm=self.confirm, note=ser.validated_data["note"],
        )
        return Response(DeliverySerializer(_base().get(pk=pk)).data)


class DeliveryConfirmView(_RespondView):
    confirm = True


class DeliveryRejectView(_RespondView):
    confirm = False


class DeliveryPendingCountView(APIView):
    """تعداد کالاهایی که کاربر باید دریافتشان را تأیید کند (برای نشان منو)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        count = Delivery.objects.filter(recipient=request.user, status=Delivery.Status.PENDING).count()
        return Response({"count": count})
