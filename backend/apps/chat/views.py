from django.http import FileResponse
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.errors import DomainError, NotFoundError

from . import services
from .models import Message, MessageAttachment
from .serializers import ConversationSerializer, MessageSerializer

PAGE = 50


class ChatPermission(IsAuthenticated):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if not services.can_chat(request.user):
            raise PermissionDenied("شما به گفتگو دسترسی ندارید.")
        return True


def _conv_data(request, conv_id=None):
    qs = services.conversations_for(request.user).prefetch_related("member_links__user")
    ctx = {"request": request, "can_manage": services.can_manage(request.user)}
    if conv_id is not None:
        return ConversationSerializer(get_object_or_404(qs, pk=conv_id), context=ctx).data
    return ConversationSerializer(qs, many=True, context=ctx).data


class PersonSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    full_name = serializers.CharField()
    username = serializers.CharField()


class RoomWriteSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=120)
    member_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)


class RoomUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=120, required=False)
    add_member_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    remove_member_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)


class ConversationsView(APIView):
    permission_classes = [ChatPermission]

    def get(self, request):
        return Response({"results": _conv_data(request), "can_manage": services.can_manage(request.user)})


class UnreadView(APIView):
    permission_classes = [ChatPermission]

    def get(self, request):
        return Response({"unread": services.unread_total(request.user)})


class ContactsView(APIView):
    permission_classes = [ChatPermission]

    def get(self, request):
        return Response(PersonSerializer(services.contacts_for(request.user), many=True).data)


class RoomsView(APIView):
    permission_classes = [ChatPermission]

    def post(self, request):
        ser = RoomWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        conv = services.create_room(
            actor=request.user, request=request._request,
            title=ser.validated_data["title"], member_ids_=ser.validated_data["member_ids"],
        )
        return Response(_conv_data(request, conv.pk), status=status.HTTP_201_CREATED)


class RoomDetailView(APIView):
    permission_classes = [ChatPermission]

    def get(self, request, pk):
        conv = services.get_conversation(request.user, pk)
        members = conv.member_links.select_related("user").order_by("user__first_name", "user__last_name")
        return Response(
            {
                "conversation": _conv_data(request, pk),
                "members": [{"id": m.user_id, "full_name": m.user.full_name, "username": m.user.username} for m in members],
            }
        )

    def patch(self, request, pk):
        conv = services.get_conversation(request.user, pk)
        ser = RoomUpdateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.update_room(
            actor=request.user, request=request._request, conv=conv,
            title=ser.validated_data.get("title"),
            add_ids=ser.validated_data["add_member_ids"], remove_ids=ser.validated_data["remove_member_ids"],
        )
        return self.get(request, pk)

    def delete(self, request, pk):
        services.archive_room(actor=request.user, request=request._request, conv=services.get_conversation(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class DirectView(APIView):
    permission_classes = [ChatPermission]

    def post(self, request):
        try:
            target = int(request.data.get("user_id"))
        except (TypeError, ValueError) as exc:
            raise DomainError("کاربر را انتخاب کنید.", fields={"user_id": ["کاربر نامعتبر."]}) from exc
        conv = services.open_direct(actor=request.user, target_id=target)
        return Response(_conv_data(request, conv.pk), status=status.HTTP_201_CREATED)


class MessagesView(APIView):
    permission_classes = [ChatPermission]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request, pk):
        conv = services.get_conversation(request.user, pk)
        qs = Message.objects.filter(conversation=conv).select_related("sender").prefetch_related("attachments").order_by("-id")
        before = request.query_params.get("before")
        if before and before.isdigit():
            qs = qs.filter(id__lt=int(before))
        rows = list(qs[: PAGE + 1])
        has_more = len(rows) > PAGE
        rows = list(reversed(rows[:PAGE]))
        return Response({"results": MessageSerializer(rows, many=True).data, "has_more": has_more})

    def post(self, request, pk):
        conv = services.get_conversation(request.user, pk)
        msg = services.send_message(
            actor=request.user, conv=conv, body=str(request.data.get("body", "")),
            uploads=request.FILES.getlist("files"),
        )
        return Response(MessageSerializer(msg).data, status=status.HTTP_201_CREATED)


class ReadView(APIView):
    permission_classes = [ChatPermission]

    def post(self, request, pk):
        services.mark_read(user=request.user, conv=services.get_conversation(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)




class AttachmentView(APIView):
    """دانلود پیوست پیام فقط برای اعضای همان گفتگو. تصاویر با ?inline=1 داخل صفحه نمایش داده می‌شوند."""

    permission_classes = [ChatPermission]

    def get(self, request, pk):
        attachment = get_object_or_404(
            MessageAttachment.objects.filter(message__conversation__member_links__user=request.user), pk=pk
        )
        try:
            handle = attachment.file.open("rb")
        except FileNotFoundError as exc:
            raise NotFoundError("فایل روی سرور پیدا نشد.") from exc
        inline = request.query_params.get("inline") == "1" and attachment.is_image
        response = FileResponse(
            handle, as_attachment=not inline, filename=attachment.original_name, content_type=attachment.mime
        )
        response["Cache-Control"] = "private, max-age=3600"
        response["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; sandbox"
        response["X-Content-Type-Options"] = "nosniff"
        return response
