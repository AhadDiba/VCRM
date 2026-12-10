import pytest
from asgiref.sync import async_to_sync
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from rest_framework.test import APIClient

from apps.audit.models import AuditLog
from apps.chat.consumers import SameOriginMiddleware
from apps.chat.models import Conversation
from apps.chat.routing import websocket_urlpatterns

from .conftest import make_user

pytestmark = pytest.mark.django_db

CHAT = "/api/v1/chat"


def client_for(user) -> APIClient:
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def sara(sales):
    return make_user("sara", projects=[sales], first_name="سارا", last_name="احمدی")


@pytest.fixture
def reza(finance):
    return make_user("reza", projects=[finance], first_name="رضا", last_name="کریمی")


def make_room(admin_client, *members, title="هماهنگی هفتگی"):
    res = admin_client.post(f"{CHAT}/rooms", {"title": title, "member_ids": [m.id for m in members]}, format="json")
    assert res.status_code == 201, res.data
    return res.data


# ---------------------------------------------------------------- اتاق


def test_admin_creates_room_with_chosen_members(admin_client, admin_user, standard_user, sara, reza):
    room = make_room(admin_client, standard_user, sara)
    assert room["kind"] == "room" and room["title"] == "هماهنگی هفتگی"
    assert room["member_count"] == 3  # مدیر خودکار عضو می‌شود
    assert room["can_manage"] is True
    assert AuditLog.objects.filter(action="chat.room_created").count() == 1

    ids = lambda u: [c["id"] for c in client_for(u).get(f"{CHAT}/conversations").data["results"]]  # noqa: E731
    assert ids(standard_user) == [room["id"]]
    assert ids(reza) == []  # عضو نیست، اتاق را نمی‌بیند
    assert client_for(reza).get(f"{CHAT}/conversations/{room['id']}/messages").status_code == 404


def test_standard_user_cannot_create_or_manage_rooms(admin_client, user_client, standard_user, sara):
    assert user_client.post(f"{CHAT}/rooms", {"title": "x", "member_ids": [sara.id]}, format="json").status_code == 403
    room = make_room(admin_client, standard_user)
    res = user_client.patch(f"{CHAT}/rooms/{room['id']}", {"add_member_ids": [sara.id]}, format="json")
    assert res.status_code == 403
    assert user_client.get(f"{CHAT}/conversations").data["results"][0]["can_manage"] is False


def test_admin_adds_and_removes_members(admin_client, standard_user, sara, reza):
    room = make_room(admin_client, standard_user)
    url = f"{CHAT}/rooms/{room['id']}"
    res = admin_client.patch(url, {"add_member_ids": [sara.id, reza.id], "remove_member_ids": [standard_user.id]}, format="json")
    assert res.status_code == 200
    assert res.data["conversation"]["member_count"] == 3
    names = {m["full_name"] for m in res.data["members"]}
    assert "سارا احمدی" in names and "علی رضایی" not in names
    assert client_for(standard_user).get(f"{CHAT}/conversations/{room['id']}/messages").status_code == 404
    res = admin_client.patch(url, {"title": "  "}, format="json")
    assert res.status_code == 400
    assert admin_client.patch(url, {"add_member_ids": [99999]}, format="json").status_code == 400


def test_archived_room_disappears(admin_client, standard_user):
    room = make_room(admin_client, standard_user)
    assert admin_client.delete(f"{CHAT}/rooms/{room['id']}").status_code == 204
    assert client_for(standard_user).get(f"{CHAT}/conversations").data["results"] == []


# ---------------------------------------------------------------- پیام خصوصی


def test_admin_can_message_any_user_privately(admin_client, admin_user, standard_user, sara):
    res = admin_client.post(f"{CHAT}/direct", {"user_id": sara.id}, format="json")
    assert res.status_code == 201
    conv = res.data
    assert conv["kind"] == "direct" and conv["title"] == "سارا احمدی"
    # باز کردن دوباره همان گفتگو را برمی‌گرداند
    assert admin_client.post(f"{CHAT}/direct", {"user_id": sara.id}, format="json").data["id"] == conv["id"]
    contacts = {c["id"] for c in admin_client.get(f"{CHAT}/contacts").data}
    assert {standard_user.id, sara.id} <= contacts and admin_user.id not in contacts
    # از دید سارا عنوان گفتگو نام مدیر است
    assert client_for(sara).get(f"{CHAT}/conversations").data["results"][0]["title"] == admin_user.full_name


def test_standard_user_can_only_message_admins(admin_user, standard_user, sara):
    ali = client_for(standard_user)
    assert [c["id"] for c in ali.get(f"{CHAT}/contacts").data] == [admin_user.id]
    assert ali.post(f"{CHAT}/direct", {"user_id": sara.id}, format="json").status_code == 403
    assert ali.post(f"{CHAT}/direct", {"user_id": admin_user.id}, format="json").status_code == 201
    assert ali.post(f"{CHAT}/direct", {"user_id": standard_user.id}, format="json").status_code == 400


def test_messages_unread_and_read(admin_client, admin_user, standard_user, sara):
    room = make_room(admin_client, standard_user, sara)
    url = f"{CHAT}/conversations/{room['id']}"
    assert admin_client.post(f"{url}/messages", {"body": "  "}, format="json").status_code == 400
    for text in ["سلام به همه", "جلسه ساعت ۱۰ است"]:
        assert admin_client.post(f"{url}/messages", {"body": text}, format="json").status_code == 201
    ali = client_for(standard_user)
    assert ali.get(f"{CHAT}/unread").data == {"unread": 2}
    conv = ali.get(f"{CHAT}/conversations").data["results"][0]
    assert conv["unread"] == 2 and conv["last_message"]["body"] == "جلسه ساعت ۱۰ است"
    assert admin_client.get(f"{CHAT}/unread").data == {"unread": 0}  # پیام خودش خوانده‌نشده نیست

    msgs = ali.get(f"{url}/messages").data
    assert [m["body"] for m in msgs["results"]] == ["سلام به همه", "جلسه ساعت ۱۰ است"]
    assert msgs["results"][0]["sender"]["full_name"] == admin_user.full_name
    assert ali.post(f"{url}/read").status_code == 204
    assert ali.get(f"{CHAT}/unread").data == {"unread": 0}

    assert ali.post(f"{url}/messages", {"body": "حاضرم"}, format="json").status_code == 201
    assert client_for(sara).get(f"{CHAT}/unread").data == {"unread": 3}


def test_message_pagination(admin_client, standard_user):
    room = make_room(admin_client, standard_user)
    url = f"{CHAT}/conversations/{room['id']}/messages"
    for i in range(55):
        admin_client.post(url, {"body": f"پیام {i}"}, format="json")
    first = admin_client.get(url).data
    assert len(first["results"]) == 50 and first["has_more"] is True
    assert first["results"][-1]["body"] == "پیام 54"
    older = admin_client.get(url, {"before": first["results"][0]["id"]}).data
    assert [m["body"] for m in older["results"]] == [f"پیام {i}" for i in range(5)] and older["has_more"] is False


def test_user_without_chat_permission_is_blocked(admin_client, standard_user):
    from apps.accounts.models import UserRole

    UserRole.objects.filter(user=standard_user).delete()
    standard_user._crm_grants = None
    res = client_for(standard_user).get(f"{CHAT}/conversations")
    assert res.status_code == 403


# ---------------------------------------------------------------- لحظه‌ای


class _InjectUser:
    def __init__(self, inner, user):
        self.inner, self.user = inner, user

    async def __call__(self, scope, receive, send):
        return await self.inner({**scope, "user": self.user}, receive, send)


def _app(user):
    return SameOriginMiddleware(_InjectUser(URLRouter(websocket_urlpatterns), user))


def test_websocket_pushes_new_messages(admin_client, admin_user, standard_user, django_capture_on_commit_callbacks):
    from asgiref.sync import sync_to_async

    room = make_room(admin_client, standard_user)

    def post_message():
        with django_capture_on_commit_callbacks(execute=True):
            res = admin_client.post(f"{CHAT}/conversations/{room['id']}/messages", {"body": "پیام لحظه‌ای"}, format="json")
        assert res.status_code == 201

    async def scenario():
        comm = WebsocketCommunicator(_app(standard_user), "/ws/", headers=[(b"origin", b"http://crm.local"), (b"host", b"crm.local")])
        connected, _ = await comm.connect()
        assert connected
        await comm.send_json_to({"type": "ping"})
        assert await comm.receive_json_from(timeout=2) == {"type": "pong"}
        await sync_to_async(post_message)()
        event = await comm.receive_json_from(timeout=2)
        await comm.disconnect()
        return event

    event = async_to_sync(scenario)()
    assert event["type"] == "message.created"
    assert event["conversation_id"] == room["id"]
    assert event["message"]["body"] == "پیام لحظه‌ای"


def test_websocket_rejects_foreign_origin_and_anonymous(standard_user):
    from django.contrib.auth.models import AnonymousUser

    async def try_connect(user, origin):
        comm = WebsocketCommunicator(_app(user), "/ws/", headers=[(b"origin", origin), (b"host", b"crm.local")])
        connected, _ = await comm.connect()
        await comm.disconnect()
        return connected

    assert async_to_sync(try_connect)(standard_user, b"https://evil.example") is False
    assert async_to_sync(try_connect)(AnonymousUser(), b"http://crm.local") is False
    assert async_to_sync(try_connect)(standard_user, b"http://crm.local") is True


def test_direct_key_is_unique_per_pair(admin_client, admin_user, sara):
    first = admin_client.post(f"{CHAT}/direct", {"user_id": sara.id}, format="json").data["id"]
    second = client_for(sara).post(f"{CHAT}/direct", {"user_id": admin_user.id}, format="json").data["id"]
    assert first == second
    assert Conversation.objects.filter(kind="direct").count() == 1


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture
def media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path / "media"
    return settings.MEDIA_ROOT


def _upload(name, content, mime="application/octet-stream"):
    from django.core.files.uploadedfile import SimpleUploadedFile

    return SimpleUploadedFile(name, content, content_type=mime)


def test_send_files_in_chat(media, admin_client, standard_user, sara):
    room = make_room(admin_client, standard_user)
    url = f"{CHAT}/conversations/{room['id']}/messages"
    ali = client_for(standard_user)

    # فقط فایل، بدون متن
    res = ali.post(url, {"files": [_upload("نقشه.png", PNG), _upload("گزارش.pdf", b"%PDF-1.4 test")]}, format="multipart")
    assert res.status_code == 201, res.data
    assert res.data["body"] == ""
    files = res.data["attachments"]
    assert [f["original_name"] for f in files] == ["نقشه.png", "گزارش.pdf"]
    assert files[0]["is_image"] is True and files[1]["is_image"] is False

    # متن همراه فایل
    res = admin_client.post(url, {"body": "فاکتور پیوست شد", "files": [_upload("f.txt", b"hello")]}, format="multipart")
    assert res.status_code == 201 and res.data["body"] == "فاکتور پیوست شد"

    listed = admin_client.get(url).data["results"]
    assert [len(m["attachments"]) for m in listed] == [2, 1]
    conv = ali.get(f"{CHAT}/conversations").data["results"][0]
    assert conv["last_message"]["body"] == "فاکتور پیوست شد"

    # دانلود برای اعضا؛ تصویر با inline داخل صفحه
    img = admin_client.get(files[0]["url"] + "?inline=1")
    assert img.status_code == 200 and img["Content-Type"] == "image/png"
    assert "inline" in img["Content-Disposition"]
    pdf = ali.get(files[1]["url"] + "?inline=1")
    assert "attachment" in pdf["Content-Disposition"]
    assert b"".join(pdf.streaming_content).startswith(b"%PDF")
    # غیرعضو دسترسی ندارد
    assert client_for(sara).get(files[0]["url"]).status_code == 404


def test_chat_file_validation(media, admin_client, standard_user):
    room = make_room(admin_client, standard_user)
    url = f"{CHAT}/conversations/{room['id']}/messages"
    bad = admin_client.post(url, {"files": [_upload("virus.exe", b"MZ\x90\x00")]}, format="multipart")
    assert bad.status_code == 400 and "files" in bad.data["fields"]
    fake = admin_client.post(url, {"files": [_upload("photo.png", b"not a png")]}, format="multipart")
    assert fake.status_code == 400
    assert admin_client.post(url, {"body": "  "}, format="multipart").status_code == 400
    # هیچ پیام یا فایلی ذخیره نشده است
    assert admin_client.get(url).data["results"] == []
    assert not any(p.is_file() for p in media.rglob("*")) if media.exists() else True


def test_last_message_with_only_file_shows_placeholder(media, admin_client, standard_user):
    room = make_room(admin_client, standard_user)
    admin_client.post(f"{CHAT}/conversations/{room['id']}/messages", {"files": [_upload("a.png", PNG)]}, format="multipart")
    conv = client_for(standard_user).get(f"{CHAT}/conversations").data["results"][0]
    assert conv["last_message"]["body"] == "📎 فایل"
