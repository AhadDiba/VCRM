"""قواعد گفتگو.

- مدیر (مجوز سراسری chat.with_users): اتاق می‌سازد، اعضای دلخواه اضافه/حذف می‌کند و به هر کاربر فعالی پیام خصوصی می‌دهد.
- کاربر عادی (chat.with_admin): در اتاق‌هایی که عضو است پیام می‌دهد و فقط با مدیران گفتگوی خصوصی باز می‌کند.
"""

from django.db import transaction
from django.db.models import Count, F, OuterRef, QuerySet, Subquery
from django.db.models.functions import Coalesce

from apps.accounts.access import get_grants
from apps.accounts.models import User
from apps.audit.services import Actions, log_action
from apps.core.errors import DomainError, NotFoundError, PermissionDeniedError
from apps.tasks import files

from .models import Conversation, ConversationMember, Message, MessageAttachment
from .realtime import notify_users

MAX_ROOM_MEMBERS = 500


# ---------------------------------------------------------------- مجوزها


def can_manage(user) -> bool:
    return get_grants(user).has("chat.with_users")


def can_chat(user) -> bool:
    grants = get_grants(user)
    return grants.has("chat.with_users") or grants.has_any_scope("chat.with_admin")


def chat_admins() -> QuerySet[User]:
    """کاربرانی که مجوز سراسری مدیریت گفتگو دارند."""
    return User.objects.filter(
        is_active=True,
        role_assignments__role__is_active=True,
        role_assignments__project__isnull=True,
        role_assignments__role__permissions__code="chat.with_users",
    ).distinct()


def contacts_for(user) -> QuerySet[User]:
    """کسانی که کاربر می‌تواند با آن‌ها گفتگوی خصوصی باز کند."""
    if can_manage(user):
        qs = User.objects.filter(is_active=True)
    elif can_chat(user):
        qs = chat_admins()
    else:
        qs = User.objects.none()
    return qs.exclude(pk=user.pk).order_by("first_name", "last_name", "username")


# ---------------------------------------------------------------- خواندن


def conversations_for(user) -> QuerySet[Conversation]:
    """گفتگوهای کاربر با تعداد اعضا، پیام‌های خوانده‌نشده و آخرین پیام.

    همه شمارش‌ها با Subquery است؛ فیلتر «عضو بودن» روی همان join شمارش، تعداد را به یک ردیف محدود می‌کرد.
    """
    my_link = ConversationMember.objects.filter(conversation=OuterRef("pk"), user=user)
    last = Message.objects.filter(conversation=OuterRef("pk")).order_by("-id")
    members = (
        ConversationMember.objects.filter(conversation=OuterRef("pk"))
        .values("conversation").annotate(c=Count("id")).values("c")
    )
    unread = (
        Message.objects.filter(conversation=OuterRef("pk"), id__gt=OuterRef("my_last_read"))
        .exclude(sender=user)
        .values("conversation").annotate(c=Count("id")).values("c")
    )
    return (
        Conversation.objects.filter(
            pk__in=ConversationMember.objects.filter(user=user).values("conversation"), is_archived=False
        )
        .annotate(
            my_last_read=Subquery(my_link.values("last_read_message_id")[:1]),
            member_count=Coalesce(Subquery(members), 0),
            last_message_body=Subquery(last.values("body")[:1]),
            last_message_sender_id=Subquery(last.values("sender_id")[:1]),
        )
        .annotate(unread=Coalesce(Subquery(unread), 0))
        .order_by(F("last_message_at").desc(nulls_last=True), "-created_at")
    )


def get_conversation(user, pk: int) -> Conversation:
    conv = Conversation.objects.filter(pk=pk, member_links__user=user, is_archived=False).first()
    if conv is None:
        raise NotFoundError("گفتگو پیدا نشد یا عضو آن نیستید.")
    return conv


def member_ids(conv: Conversation) -> list[int]:
    return list(conv.member_links.values_list("user_id", flat=True))


def unread_total(user) -> int:
    return sum(c.unread for c in conversations_for(user))


# ---------------------------------------------------------------- اتاق


def _active_users(ids) -> list[int]:
    ids = set(ids or [])
    found = set(User.objects.filter(pk__in=ids, is_active=True).values_list("pk", flat=True))
    if found != ids:
        raise DomainError("بعضی از کاربران انتخاب‌شده وجود ندارند یا غیرفعال‌اند.", fields={"member_ids": ["کاربر نامعتبر."]})
    return sorted(found)


def _require_manager(actor, conv: Conversation | None = None) -> None:
    if not can_manage(actor):
        raise PermissionDeniedError("فقط مدیر می‌تواند اتاق گفتگو را مدیریت کند.")
    if conv is not None and conv.kind != Conversation.Kind.ROOM:
        raise DomainError("این گفتگو اتاق گروهی نیست.")


def _event(kind: str, conv: Conversation, **extra) -> dict:
    return {"type": kind, "conversation_id": conv.pk, **extra}


@transaction.atomic
def create_room(*, actor, request, title: str, member_ids_: list[int]) -> Conversation:
    _require_manager(actor)
    title = (title or "").strip()
    if not title:
        raise DomainError("نام اتاق الزامی است.", fields={"title": ["نام اتاق الزامی است."]})
    ids = set(_active_users(member_ids_)) | {actor.pk}
    if len(ids) > MAX_ROOM_MEMBERS:
        raise DomainError(f"حداکثر {MAX_ROOM_MEMBERS} عضو مجاز است.")
    conv = Conversation.objects.create(kind=Conversation.Kind.ROOM, title=title[:120], created_by=actor)
    ConversationMember.objects.bulk_create([ConversationMember(conversation=conv, user_id=u) for u in ids])
    log_action(Actions.CHAT_ROOM_CREATED, actor=actor, target=conv, request=request, title=conv.title, member_ids=sorted(ids))
    notify_users(ids, _event("conversation.updated", conv))
    return conv


@transaction.atomic
def update_room(*, actor, request, conv: Conversation, title: str | None = None,
                add_ids: list[int] | None = None, remove_ids: list[int] | None = None) -> Conversation:
    _require_manager(actor, conv)
    before = set(member_ids(conv))
    changes: dict = {}
    if title is not None:
        title = title.strip()
        if not title:
            raise DomainError("نام اتاق الزامی است.", fields={"title": ["نام اتاق الزامی است."]})
        if title != conv.title:
            changes["title"] = [conv.title, title]
            conv.title = title[:120]
            conv.save(update_fields=["title"])
    added = set(_active_users(add_ids)) - before if add_ids else set()
    removed = (set(remove_ids or []) & before) - {actor.pk}
    if len(before | added) > MAX_ROOM_MEMBERS:
        raise DomainError(f"حداکثر {MAX_ROOM_MEMBERS} عضو مجاز است.")
    if added:
        ConversationMember.objects.bulk_create([ConversationMember(conversation=conv, user_id=u) for u in added])
        changes["added"] = sorted(added)
    if removed:
        ConversationMember.objects.filter(conversation=conv, user_id__in=removed).delete()
        changes["removed"] = sorted(removed)
    if changes:
        log_action(Actions.CHAT_ROOM_UPDATED, actor=actor, target=conv, request=request, changes=changes)
        notify_users(before | added, _event("conversation.updated", conv))
    return conv


@transaction.atomic
def archive_room(*, actor, request, conv: Conversation) -> None:
    _require_manager(actor, conv)
    conv.is_archived = True
    conv.save(update_fields=["is_archived"])
    log_action(Actions.CHAT_ROOM_ARCHIVED, actor=actor, target=conv, request=request, title=conv.title)
    notify_users(member_ids(conv), _event("conversation.updated", conv))


# ---------------------------------------------------------------- پیام خصوصی


@transaction.atomic
def open_direct(*, actor, target_id: int) -> Conversation:
    target = User.objects.filter(pk=target_id, is_active=True).first()
    if target is None or target.pk == actor.pk:
        raise DomainError("کاربر انتخاب‌شده معتبر نیست.", fields={"user_id": ["کاربر نامعتبر."]})
    if not contacts_for(actor).filter(pk=target.pk).exists():
        raise PermissionDeniedError("شما مجوز پیام خصوصی به این کاربر را ندارید.")
    a, b = sorted([actor.pk, target.pk])
    conv, created = Conversation.objects.get_or_create(
        direct_key=f"{a}:{b}", defaults={"kind": Conversation.Kind.DIRECT, "created_by": actor}
    )
    if created:
        ConversationMember.objects.bulk_create(
            [ConversationMember(conversation=conv, user_id=a), ConversationMember(conversation=conv, user_id=b)]
        )
    elif conv.is_archived:
        conv.is_archived = False
        conv.save(update_fields=["is_archived"])
    return conv


# ---------------------------------------------------------------- پیام


def send_message(*, actor, conv: Conversation, body: str, uploads: list | None = None) -> Message:
    body = (body or "").strip()
    uploads = uploads or []
    if not body and not uploads:
        raise DomainError("پیام خالی است.", fields={"body": ["متن پیام را بنویسید یا فایلی پیوست کنید."]})
    if len(body) > 4000:
        raise DomainError("پیام بیش از ۴۰۰۰ کاراکتر است.", fields={"body": ["پیام طولانی است."]})
    if len(uploads) > files.MAX_FILES_PER_REQUEST:
        raise DomainError(
            f"حداکثر {files.MAX_FILES_PER_REQUEST} فایل در هر پیام مجاز است.", fields={"files": ["تعداد فایل زیاد است."]}
        )
    for upload in uploads:
        files.validate_upload(upload)

    saved: list[str] = []
    try:
        with transaction.atomic():
            conv = Conversation.objects.select_for_update().get(pk=conv.pk)
            if conv.is_archived:
                raise DomainError("این گفتگو بایگانی شده است.")
            if not conv.member_links.filter(user=actor).exists():
                raise PermissionDeniedError("عضو این گفتگو نیستید.")
            if conv.kind == Conversation.Kind.DIRECT:
                # اگر طرف مقابل غیرفعال شده یا دیگر مجاز نیست، پیام خصوصی ممکن نیست
                other = conv.member_links.exclude(user=actor).values_list("user_id", flat=True).first()
                if other is None or not contacts_for(actor).filter(pk=other).exists():
                    raise PermissionDeniedError("امکان ارسال پیام در این گفتگو وجود ندارد.")
            msg = Message.objects.create(conversation=conv, sender=actor, body=body)
            for upload in uploads:
                stored = files.store_upload(upload, folder=f"chat/{conv.pk}")
                saved.append(stored.path)
                MessageAttachment.objects.create(
                    message=msg, file=stored.path, original_name=stored.original_name,
                    mime=stored.mime, size=stored.size, sha256=stored.sha256,
                )
            conv.last_message_at = msg.created_at
            conv.save(update_fields=["last_message_at"])
            ConversationMember.objects.filter(conversation=conv, user=actor).update(last_read_message_id=msg.pk)
            from .serializers import MessageSerializer

            notify_users(member_ids(conv), _event("message.created", conv, message=MessageSerializer(msg).data))
            return msg
    except Exception:
        # اگر تراکنش برگشت خورد، فایل‌های ذخیره‌شده روی دیسک یتیم نمانند
        files.delete_stored(saved)
        raise


def mark_read(*, user, conv: Conversation) -> None:
    last = conv.messages.order_by("-id").values_list("id", flat=True).first() or 0
    updated = ConversationMember.objects.filter(conversation=conv, user=user, last_read_message_id__lt=last).update(
        last_read_message_id=last
    )
    if updated:
        notify_users([user.pk], _event("conversation.read", conv))


