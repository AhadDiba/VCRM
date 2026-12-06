from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import require, require_global
from apps.audit.models import AuditLog
from apps.audit.services import ACTION_LABELS_FA

from . import services
from .selectors import projects_visible_to


class ProjectSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(max_length=150)
    location = serializers.CharField(max_length=255)
    start_date = serializers.DateField()
    description = serializers.CharField(allow_blank=True, required=False, default="")
    is_active = serializers.BooleanField(required=False, default=True)
    member_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)


class MembersSerializer(serializers.Serializer):
    user_ids = serializers.ListField(child=serializers.IntegerField(), allow_empty=True)


class ProjectListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), require("project.view")()]
        return [IsAuthenticated(), require_global("project.manage")()]

    def get(self, request):
        return Response(ProjectSerializer(projects_visible_to(request.user), many=True).data)

    def post(self, request):
        ser = ProjectSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = {k: v for k, v in ser.validated_data.items() if k != "is_active"}
        project = services.create_project(actor=request.user, request=request._request, **data)
        return Response(
            ProjectSerializer(projects_visible_to(request.user).get(pk=project.pk)).data,
            status=status.HTTP_201_CREATED,
        )


class ProjectDetailView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), require("project.view")()]
        return [IsAuthenticated(), require_global("project.manage")()]

    def get(self, request, pk):
        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        return Response(ProjectSerializer(project).data)

    def patch(self, request, pk):
        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        ser = ProjectSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        services.update_project(actor=request.user, request=request._request, project=project, data=ser.validated_data)
        return Response(ProjectSerializer(projects_visible_to(request.user).get(pk=pk)).data)


class ProjectMembersView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), require("project.view")()]
        return [IsAuthenticated(), require_global("project.manage")()]

    def get(self, request, pk):
        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        members = project.members.filter(is_active=True).order_by("first_name", "last_name")
        return Response(
            [{"id": u.id, "username": u.username, "full_name": u.full_name} for u in members]
        )

    def put(self, request, pk):
        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        ser = MembersSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.set_members(
            actor=request.user, request=request._request, project=project, user_ids=ser.validated_data["user_ids"]
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProjectActivityView(APIView):
    """فعالیت‌های اخیر پروژه: رویدادهای خود پروژه و تسک‌های آن."""

    permission_classes = [IsAuthenticated, require("project.view")]

    def get(self, request, pk):
        project = get_object_or_404(projects_visible_to(request.user), pk=pk)
        logs = (
            AuditLog.objects.select_related("actor")
            .filter(
                Q(target_type="projects.project", target_id=str(project.pk))
                | Q(target_type="tasks.task", metadata__project_id=project.pk)
            )[:20]
        )
        return Response(
            [
                {
                    "id": log.id,
                    "action": log.action,
                    "action_label": ACTION_LABELS_FA.get(log.action, log.action),
                    "actor_name": log.actor.full_name if log.actor else log.actor_username,
                    "created_at": log.created_at,
                }
                for log in logs
            ]
        )
