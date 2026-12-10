from django.db.models import Q, Sum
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
from .models import Payment


class PersonSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    full_name = serializers.CharField()


class ProjectBriefSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()


class PaymentSerializer(serializers.ModelSerializer):
    recipient = PersonSerializer(read_only=True)
    created_by = PersonSerializer(read_only=True)
    project = ProjectBriefSerializer(read_only=True, allow_null=True)
    method_label = serializers.CharField(source="get_method_display", read_only=True)

    class Meta:
        model = Payment
        fields = [
            "id", "recipient", "amount", "paid_on", "reason", "method", "method_label", "project", "note",
            "created_by", "created_at", "updated_at",
        ]


class PaymentWriteSerializer(serializers.Serializer):
    recipient_id = serializers.IntegerField()
    amount = serializers.IntegerField(min_value=1, max_value=10**15)
    paid_on = serializers.DateField(required=False, allow_null=True, default=None)
    reason = serializers.CharField(max_length=255)
    method = serializers.ChoiceField(choices=Payment.Method.choices, required=False, default=Payment.Method.TRANSFER)
    project_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)

    def validate(self, attrs):
        if "recipient_id" in attrs:
            recipient = User.objects.filter(pk=attrs.pop("recipient_id")).first()
            if recipient is None:
                raise DomainError("دریافت‌کننده وجود ندارد.", fields={"recipient_id": ["کاربر نامعتبر است."]})
            attrs["recipient"] = recipient
        if "project_id" in attrs:
            project_id = attrs.pop("project_id")
            project = Project.objects.filter(pk=project_id).first() if project_id else None
            if project_id and project is None:
                raise DomainError("پروژه انتخاب‌شده وجود ندارد.", fields={"project_id": ["پروژه نامعتبر است."]})
            attrs["project"] = project
        if "reason" in attrs:
            attrs["reason"] = attrs["reason"].strip()
            if not attrs["reason"]:
                raise DomainError("بابت پرداخت را بنویسید.", fields={"reason": ["این فیلد الزامی است."]})
        return attrs


def _base():
    return Payment.objects.select_related("recipient", "created_by", "project")


def _visible(user):
    """مدیر مالی همه پرداخت‌ها را می‌بیند؛ بقیه فقط پرداخت‌هایی که به خودشان شده است."""
    return _base() if can(user, "finance.manage") else _base().filter(recipient=user)


def _require_manage(user):
    if not can(user, "finance.manage"):
        raise PermissionDeniedError("شما مجوز انجام این عملیات را ندارید.")


class PaymentListCreateView(APIView):
    """فیلترها: q، recipient، project، method، from، to (YYYY-MM-DD)، scope=mine. جمع مبلغ فیلترشده در total است."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        p = request.query_params
        qs = _visible(request.user)
        if p.get("scope") == "mine":
            qs = qs.filter(recipient=request.user)
        if q := p.get("q", "").strip():
            qs = qs.filter(Q(reason__icontains=q) | Q(note__icontains=q))
        if (method := p.get("method")) in Payment.Method.values:
            qs = qs.filter(method=method)
        try:
            if recipient := p.get("recipient"):
                qs = qs.filter(recipient_id=int(recipient))
            if project := p.get("project"):
                qs = qs.filter(project_id=int(project))
            date_field = serializers.DateField()
            if start := p.get("from"):
                qs = qs.filter(paid_on__gte=date_field.to_internal_value(start))
            if end := p.get("to"):
                qs = qs.filter(paid_on__lte=date_field.to_internal_value(end))
        except (ValueError, serializers.ValidationError) as exc:
            raise DomainError("پارامتر فیلتر نامعتبر است.") from exc
        total = qs.aggregate(total=Sum("amount"))["total"] or 0
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        response = paginator.get_paginated_response(PaymentSerializer(page, many=True).data)
        response.data["total"] = total
        return response

    def post(self, request):
        _require_manage(request.user)
        ser = PaymentWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        payment = services.create_payment(actor=request.user, request=request._request, **ser.validated_data)
        return Response(PaymentSerializer(_base().get(pk=payment.pk)).data, status=status.HTTP_201_CREATED)


class PaymentDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        return Response(PaymentSerializer(get_object_or_404(_visible(request.user), pk=pk)).data)

    def patch(self, request, pk):
        _require_manage(request.user)
        payment = get_object_or_404(Payment, pk=pk)
        ser = PaymentWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        services.update_payment(actor=request.user, request=request._request, payment=payment, data=ser.validated_data)
        return Response(PaymentSerializer(_base().get(pk=pk)).data)

    def delete(self, request, pk):
        _require_manage(request.user)
        services.delete_payment(actor=request.user, request=request._request, payment=get_object_or_404(Payment, pk=pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class PaymentSummaryView(APIView):
    """جمع پرداخت‌ها به تفکیک دریافت‌کننده (فقط مدیر مالی)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        _require_manage(request.user)
        rows = (
            Payment.objects.values("recipient_id", "recipient__first_name", "recipient__last_name")
            .annotate(total=Sum("amount"))
            .order_by("-total")
        )
        return Response([
            {
                "recipient": {"id": r["recipient_id"], "full_name": f"{r['recipient__first_name']} {r['recipient__last_name']}".strip()},
                "total": r["total"],
            }
            for r in rows
        ])
