from django.db.models import OuterRef, Q, Subquery
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import can, require_global
from apps.accounts.models import User
from apps.core.errors import DomainError
from apps.core.pagination import StandardPagination
from apps.projects.models import Project

from . import services
from .models import Tool, ToolHandover


class PersonSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    full_name = serializers.CharField()


class ProjectBriefSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()


class HandoverSerializer(serializers.ModelSerializer):
    holder = PersonSerializer(read_only=True)
    project = ProjectBriefSerializer(read_only=True)
    handed_by = PersonSerializer(read_only=True)
    returned_by = PersonSerializer(read_only=True)
    tool = serializers.SerializerMethodField()

    class Meta:
        model = ToolHandover
        fields = [
            "id", "tool", "holder", "project", "handed_on", "handed_by", "note",
            "returned_on", "returned_by", "return_note", "created_at",
        ]

    def get_tool(self, obj):
        return {"id": obj.tool_id, "name": obj.tool.name, "serial": obj.tool.serial}


class ToolSerializer(serializers.ModelSerializer):
    current = serializers.SerializerMethodField()

    class Meta:
        model = Tool
        fields = ["id", "name", "serial", "description", "is_active", "created_at", "current"]

    def get_current(self, obj):
        handover = getattr(obj, "open_handover", None)
        if handover is None:
            return None
        return {
            "handover_id": handover.pk,
            "holder": {"id": handover.holder_id, "full_name": handover.holder.full_name},
            "project": {"id": handover.project_id, "name": handover.project.name},
            "handed_on": handover.handed_on,
        }


class ToolWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    serial = serializers.CharField(max_length=100, allow_blank=True, required=False, default="")
    description = serializers.CharField(allow_blank=True, required=False, default="")
    is_active = serializers.BooleanField(required=False)


class HandoverWriteSerializer(serializers.Serializer):
    holder_id = serializers.IntegerField()
    project_id = serializers.IntegerField()
    handed_on = serializers.DateField(required=False, allow_null=True, default=None)
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)


class ReturnWriteSerializer(serializers.Serializer):
    returned_on = serializers.DateField(required=False, allow_null=True, default=None)
    note = serializers.CharField(allow_blank=True, required=False, default="", max_length=2000)


def _attach_open_handovers(tools: list[Tool]) -> list[Tool]:
    open_by_tool = {
        h.tool_id: h
        for h in ToolHandover.objects.filter(tool__in=tools, returned_on__isnull=True).select_related("holder", "project")
    }
    for tool in tools:
        tool.open_handover = open_by_tool.get(tool.pk)
    return tools


def _int(value):
    if value in (None, ""):
        return None
    try:
        return int(value)
    except (TypeError, ValueError) as exc:
        raise DomainError("پارامتر فیلتر نامعتبر است.") from exc


class ToolListCreateView(APIView):
    """فهرست ابزارها برای مدیر. فیلترها: q، status=available|handed|inactive، project، holder."""

    permission_classes = [IsAuthenticated, require_global("tool.manage")]

    def get(self, request):
        p = request.query_params
        qs = Tool.objects.all()
        open_handovers = ToolHandover.objects.filter(tool=OuterRef("pk"), returned_on__isnull=True)
        qs = qs.annotate(open_id=Subquery(open_handovers.values("pk")[:1]))
        if q := p.get("q", "").strip():
            qs = qs.filter(Q(name__icontains=q) | Q(serial__icontains=q))
        state = p.get("status")
        if state == "available":
            qs = qs.filter(open_id__isnull=True, is_active=True)
        elif state == "handed":
            qs = qs.filter(open_id__isnull=False)
        elif state == "inactive":
            qs = qs.filter(is_active=False)
        if project := _int(p.get("project")):
            qs = qs.filter(pk__in=ToolHandover.objects.filter(project_id=project, returned_on__isnull=True).values("tool_id"))
        if holder := _int(p.get("holder")):
            qs = qs.filter(pk__in=ToolHandover.objects.filter(holder_id=holder, returned_on__isnull=True).values("tool_id"))
        paginator = StandardPagination()
        page = _attach_open_handovers(list(paginator.paginate_queryset(qs, request, view=self)))
        return paginator.get_paginated_response(ToolSerializer(page, many=True).data)

    def post(self, request):
        ser = ToolWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = {k: v for k, v in ser.validated_data.items() if k != "is_active"}
        tool = services.create_tool(actor=request.user, request=request._request, **data)
        return Response(ToolSerializer(_attach_open_handovers([tool])[0]).data, status=status.HTTP_201_CREATED)


class ToolDetailView(APIView):
    permission_classes = [IsAuthenticated, require_global("tool.manage")]

    def get(self, request, pk):
        tool = get_object_or_404(Tool, pk=pk)
        return Response(ToolSerializer(_attach_open_handovers([tool])[0]).data)

    def patch(self, request, pk):
        tool = get_object_or_404(Tool, pk=pk)
        ser = ToolWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        tool = services.update_tool(actor=request.user, request=request._request, tool=tool, data=ser.validated_data)
        return Response(ToolSerializer(_attach_open_handovers([tool])[0]).data)


class ToolHandoverView(APIView):
    permission_classes = [IsAuthenticated, require_global("tool.manage")]

    def post(self, request, pk):
        tool = get_object_or_404(Tool, pk=pk)
        ser = HandoverWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        holder = User.objects.filter(pk=d["holder_id"]).first()
        if holder is None:
            raise DomainError("کاربر انتخاب‌شده وجود ندارد.", fields={"holder_id": ["کاربر نامعتبر است."]})
        project = Project.objects.filter(pk=d["project_id"]).first()
        if project is None:
            raise DomainError("پروژه انتخاب‌شده وجود ندارد.", fields={"project_id": ["پروژه نامعتبر است."]})
        services.hand_over(
            actor=request.user, request=request._request, tool=tool, holder=holder, project=project,
            handed_on=d["handed_on"], note=d["note"],
        )
        return Response(ToolSerializer(_attach_open_handovers([tool])[0]).data, status=status.HTTP_201_CREATED)


class ToolReturnView(APIView):
    permission_classes = [IsAuthenticated, require_global("tool.manage")]

    def post(self, request, pk):
        tool = get_object_or_404(Tool, pk=pk)
        ser = ReturnWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.return_tool(
            actor=request.user, request=request._request, tool=tool,
            returned_on=ser.validated_data["returned_on"], note=ser.validated_data["note"],
        )
        return Response(ToolSerializer(_attach_open_handovers([tool])[0]).data)


class ToolHistoryView(APIView):
    permission_classes = [IsAuthenticated, require_global("tool.manage")]

    def get(self, request, pk):
        tool = get_object_or_404(Tool, pk=pk)
        rows = tool.handovers.select_related("tool", "holder", "project", "handed_by", "returned_by")
        return Response(HandoverSerializer(rows, many=True).data)


class MyToolsView(APIView):
    """ابزارهایی که الان تحویل کاربر است، و تاریخچه ابزارهایی که قبلاً داشته (?scope=history)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = ToolHandover.objects.filter(holder=request.user).select_related(
            "tool", "holder", "project", "handed_by", "returned_by"
        )
        if request.query_params.get("scope") == "history":
            qs = qs.filter(returned_on__isnull=False)[:50]
        else:
            qs = qs.filter(returned_on__isnull=True)
        return Response(HandoverSerializer(qs, many=True).data)


class ProjectToolsView(APIView):
    """ابزارهایی که الان در یک پروژه‌اند. برای مدیر ابزار و اعضای پروژه."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        from apps.projects.selectors import projects_visible_to

        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        qs = ToolHandover.objects.filter(project=project, returned_on__isnull=True).select_related(
            "tool", "holder", "project", "handed_by", "returned_by"
        )
        if not can(request.user, "tool.manage") and not project.member_links.filter(user=request.user).exists():
            qs = qs.none()
        return Response(HandoverSerializer(qs, many=True).data)
