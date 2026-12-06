from datetime import timedelta

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.models import AuditLog
from apps.core.errors import DomainError
from apps.tasks import signals
from apps.tasks.models import Task, TaskReport, TaskStatusHistory

from .conftest import make_user

pytestmark = pytest.mark.django_db

TASKS = "/api/v1/tasks"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PDF = b"%PDF-1.7\n" + b"x" * 64


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path / "media"


@pytest.fixture
def reza(finance):
    return make_user("reza", projects=[finance], first_name="رضا", last_name="کریمی")


@pytest.fixture
def sara(sales):
    return make_user("sara", projects=[sales], first_name="سارا", last_name="احمدی")


def client_for(user) -> APIClient:
    c = APIClient()
    c.force_authenticate(user)
    return c


def future(days=3):
    return (timezone.now() + timedelta(days=days)).isoformat()


def create(admin_client, project, **extra):
    payload = {"title": "بررسی فاکتورها", "project_id": project.id, "assignment_type": "project", **extra}
    res = admin_client.post(TASKS, payload, format="json")
    assert res.status_code == 201, res.data
    return res.data


# ---------------------------------------------------------------- ایجاد و اعتبارسنجی


def test_admin_creates_project_task_with_history_and_audit(admin_client, finance):
    data = create(admin_client, finance, priority="high", due_at=future())
    assert data["status"] == "new"
    assert data["status_label"] == "جدید"
    assert data["project"]["name"] == "برج آفتاب"
    assert data["priority_label"] == "زیاد"
    task = Task.objects.get(pk=data["id"])
    assert TaskStatusHistory.objects.filter(task=task, to_status="new").count() == 1
    log = AuditLog.objects.get(action="task.created")
    assert log.metadata["project_id"] == finance.id


def test_individual_task_requires_member_assignees(admin_client, finance, standard_user, sara):
    base = {"title": "x", "project_id": finance.id, "assignment_type": "users"}
    res = admin_client.post(TASKS, {**base, "assignee_ids": []}, format="json")
    assert res.status_code == 400 and "assignee_ids" in res.data["fields"]
    # سارا عضو فروش است، نه مالی
    res = admin_client.post(TASKS, {**base, "assignee_ids": [sara.id]}, format="json")
    assert res.status_code == 400
    assert res.data["message"] == "مسئولان باید کاربران فعال و عضو همین پروژه باشند."
    res = admin_client.post(TASKS, {**base, "assignee_ids": [standard_user.id]}, format="json")
    assert res.status_code == 201
    assert [a["id"] for a in res.data["assignees"]] == [standard_user.id]


def test_project_task_rejects_assignees_and_past_due(admin_client, finance, standard_user):
    base = {"title": "x", "project_id": finance.id, "assignment_type": "project"}
    assert admin_client.post(TASKS, {**base, "assignee_ids": [standard_user.id]}, format="json").status_code == 400
    past = (timezone.now() - timedelta(hours=1)).isoformat()
    res = admin_client.post(TASKS, {**base, "due_at": past}, format="json")
    assert res.status_code == 400 and res.data["fields"]["due_at"] == ["مهلت باید در آینده باشد."]


def test_standard_user_cannot_create_task(user_client, finance):
    res = user_client.post(TASKS, {"title": "x", "project_id": finance.id, "assignment_type": "project"}, format="json")
    assert res.status_code == 403


def test_task_assigned_signal_fires_on_commit(admin_client, finance, standard_user, reza, django_capture_on_commit_callbacks):
    received = []

    def handler(sender, **kw):
        received.append(sorted(kw["user_ids"]))

    signals.task_assigned.connect(handler)
    try:
        with django_capture_on_commit_callbacks(execute=True):
            create(admin_client, finance)
    finally:
        signals.task_assigned.disconnect(handler)
    assert received == [sorted([standard_user.id, reza.id])]


# ---------------------------------------------------------------- دید


def test_visibility_rules(admin_client, finance, sales, standard_user, sara):
    project_task = create(admin_client, finance)
    other = create(admin_client, sales)
    ali = client_for(standard_user)
    ids = {t["id"] for t in ali.get(TASKS).data["results"]}
    assert ids == {project_task["id"]}
    assert ali.get(f"{TASKS}/{other['id']}").status_code == 404
    assert client_for(sara).get(f"{TASKS}/{project_task['id']}").status_code == 404
    assert admin_client.get(TASKS).data["count"] == 2


def test_member_added_later_sees_project_task(admin_client, finance, sara):
    task = create(admin_client, finance)
    assert client_for(sara).get(f"{TASKS}/{task['id']}").status_code == 404
    sara.project_links.create(project=finance)
    assert client_for(sara).get(f"{TASKS}/{task['id']}").status_code == 200


def test_assignee_outside_project_still_sees_task_after_leaving(admin_client, finance, standard_user):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    standard_user.project_links.all().delete()
    assert client_for(standard_user).get(f"{TASKS}/{task['id']}").status_code == 200


def test_archived_task_disappears(admin_client, finance, user_client):
    task = create(admin_client, finance)
    assert user_client.delete(f"{TASKS}/{task['id']}").status_code == 403
    assert admin_client.delete(f"{TASKS}/{task['id']}").status_code == 204
    assert admin_client.get(f"{TASKS}/{task['id']}").status_code == 404
    assert Task.objects.filter(pk=task["id"]).exists()  # حذف نرم


# ---------------------------------------------------------------- ماشین وضعیت


def test_full_lifecycle(admin_client, finance, standard_user):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}"
    ali = client_for(standard_user)

    detail = ali.get(url).data
    assert detail["permissions"]["transitions"] == ["in_progress", "done_by_user"]
    assert detail["permissions"]["can_edit"] is False

    assert ali.post(f"{url}/status", {"status": "in_progress"}, format="json").data["status"] == "in_progress"

    res = ali.post(f"{url}/status", {"status": "done_by_user", "report": "فاکتورها بررسی شد."}, format="json")
    assert res.data["status"] == "done_by_user" and res.data["progress"] == 100
    assert res.data["report_count"] == 1

    # کاربر عادی نمی‌تواند تأیید کند
    assert ali.post(f"{url}/approve").status_code == 403

    # برگشت بدون توضیح رد می‌شود
    assert admin_client.post(f"{url}/return", {"note": ""}, format="json").status_code == 400
    res = admin_client.post(f"{url}/return", {"note": "مبلغ فاکتور ۳ اشتباه است."}, format="json")
    assert res.data["status"] == "returned"

    # «تمام شد» بدون توضیح هم پذیرفته می‌شود
    res = ali.post(f"{url}/status", {"status": "done_by_user"}, format="json")
    assert res.data["status"] == "done_by_user" and res.data["report_count"] == 1
    res = admin_client.post(f"{url}/approve")
    assert res.data["status"] == "approved"
    assert res.data["approved_by"]["id"] is not None
    assert res.data["permissions"]["can_edit"] is False

    history = [h["to_status"] for h in admin_client.get(f"{url}/history").data]
    assert history == ["new", "in_progress", "done_by_user", "returned", "done_by_user", "approved"]
    assert admin_client.get(f"{url}/history").data[3]["note"] == "مبلغ فاکتور ۳ اشتباه است."
    assert AuditLog.objects.filter(action="task.status_changed").count() == 5


def test_invalid_transition_rejected_in_persian(admin_client, finance, standard_user):
    task = create(admin_client, finance)
    res = client_for(standard_user).post(f"{TASKS}/{task['id']}/status", {"status": "approved"}, format="json")
    assert res.status_code == 400
    assert res.data == {"code": "invalid_transition", "message": "این تغییر وضعیت مجاز نیست.", "fields": {}}


def test_non_responsible_member_cannot_change_status(admin_client, finance, standard_user, reza):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    # رضا عضو مالی است و تسک را می‌بیند، ولی مسئول آن نیست
    res = client_for(reza).post(f"{TASKS}/{task['id']}/status", {"status": "in_progress"}, format="json")
    assert res.status_code == 403
    assert client_for(reza).get(f"{TASKS}/{task['id']}").data["permissions"]["transitions"] == []


def test_any_project_member_works_on_project_task(admin_client, finance, reza):
    task = create(admin_client, finance)
    res = client_for(reza).post(f"{TASKS}/{task['id']}/status", {"status": "in_progress"}, format="json")
    assert res.status_code == 200


def test_approved_task_is_locked_and_only_super_admin_reopens(admin_client, finance, standard_user):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}"
    ali = client_for(standard_user)
    ali.post(f"{url}/status", {"status": "in_progress"}, format="json")
    ali.post(f"{url}/status", {"status": "done_by_user", "report": "تمام"}, format="json")
    admin_client.post(f"{url}/approve")

    assert ali.post(f"{url}/reports", {"body": "یک گزارش دیگر"}, format="json").status_code == 400
    res = admin_client.patch(url, {"title": "تغییر"}, format="json")
    assert res.status_code == 400 and res.data["code"] == "task_locked"
    assert ali.post(f"{url}/reopen", {"note": "x"}, format="json").status_code == 403
    assert admin_client.post(f"{url}/reopen", {"note": ""}, format="json").status_code == 400
    res = admin_client.post(f"{url}/reopen", {"note": "مشتری اعتراض کرد."}, format="json")
    assert res.data["status"] == "returned" and res.data["approved_by"] is None


def test_concurrent_change_uses_row_lock(admin_client, finance, standard_user):
    """دو تغییر پشت‌سرهم از وضعیت قدیمی: دومی باید بر اساس وضعیت تازه رد شود."""
    from apps.tasks import services

    task = Task.objects.get(pk=create(admin_client, finance)["id"])
    stale = Task.objects.get(pk=task.pk)
    services.change_status(actor=standard_user, request=None, task=task, to_status="in_progress")
    with pytest.raises(DomainError) as exc:
        services.change_status(actor=standard_user, request=None, task=stale, to_status="in_progress")
    assert exc.value.code == "invalid_transition"


# ---------------------------------------------------------------- پیشرفت، گزارش، ویرایش


def test_progress_and_reports_are_append_only(admin_client, finance, standard_user, reza):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}"
    ali = client_for(standard_user)
    assert ali.post(f"{url}/progress", {"progress": 40}, format="json").data["progress"] == 40
    assert ali.post(f"{url}/progress", {"progress": 140}, format="json").status_code == 400
    assert client_for(reza).post(f"{url}/progress", {"progress": 50}, format="json").status_code == 403

    assert ali.post(f"{url}/reports", {"body": "  "}, format="json").status_code == 400
    assert ali.post(f"{url}/reports", {"body": "مرحله اول"}, format="json").status_code == 201
    assert ali.post(f"{url}/reports", {"body": "مرحله دوم"}, format="json").status_code == 201
    assert client_for(reza).post(f"{url}/reports", {"body": "x"}, format="json").status_code == 403
    reports = ali.get(f"{url}/reports").data
    assert [r["body"] for r in reports] == ["مرحله اول", "مرحله دوم"]
    card = ali.get(TASKS).data["results"][0]
    assert card["last_report"]["body"] == "مرحله دوم"
    assert card["last_report"]["author_name"] == "علی رضایی"

    report = TaskReport.objects.first()
    report.body = "دستکاری"
    with pytest.raises(RuntimeError):
        report.save()
    with pytest.raises(RuntimeError):
        report.delete()


def test_manager_edits_and_reassigns(admin_client, finance, standard_user, reza):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}"
    assert client_for(standard_user).patch(url, {"title": "x"}, format="json").status_code == 403
    res = admin_client.patch(url, {"title": "عنوان جدید", "assignee_ids": [reza.id], "priority": "urgent"}, format="json")
    assert res.status_code == 200
    assert res.data["title"] == "عنوان جدید"
    assert [a["id"] for a in res.data["assignees"]] == [reza.id]
    # علی دیگر مسئول نیست، ولی چون عضو مالی است تسک را می‌بیند
    assert client_for(standard_user).get(url).data["permissions"]["transitions"] == []
    res = admin_client.patch(url, {"assignment_type": "project"}, format="json")
    assert res.data["assignment_type"] == "project" and res.data["assignees"] == []
    log = AuditLog.objects.filter(action="task.updated").first()
    assert "assignment_type" in log.metadata["changes"]


# ---------------------------------------------------------------- پیوست


def test_attachment_upload_and_protected_download(admin_client, finance, sales, standard_user, sara):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}/attachments"
    ali = client_for(standard_user)
    upload = SimpleUploadedFile("رسید پرداخت.pdf", PDF, content_type="application/pdf")
    res = ali.post(url, {"files": [upload]}, format="multipart")
    assert res.status_code == 201, res.data
    att = res.data[0]
    assert att["original_name"] == "رسید پرداخت.pdf" and att["mime"] == "application/pdf"

    download = ali.get(att["download_url"])
    assert download.status_code == 200
    assert b"".join(download.streaming_content) == PDF
    assert "attachment" in download["Content-Disposition"]
    assert download["Content-Type"] == "application/pdf"
    # کاربر پروژه دیگر حتی با شناسه درست به فایل نمی‌رسد
    assert client_for(sara).get(att["download_url"]).status_code == 404
    assert ali.get(TASKS).data["results"][0]["attachment_count"] == 1


def test_attachment_validation(admin_client, finance, standard_user, settings):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}/attachments"
    ali = client_for(standard_user)

    res = ali.post(url, {"files": [SimpleUploadedFile("x.html", b"<script>", "text/html")]}, format="multipart")
    assert res.status_code == 400 and "مجاز نیست" in res.data["message"]
    # HTML با پسوند png جعل شده
    res = ali.post(url, {"files": [SimpleUploadedFile("x.png", b"<html><script>", "image/png")]}, format="multipart")
    assert res.status_code == 400 and "هم‌خوانی ندارد" in res.data["message"]
    settings.FILE_UPLOAD_MAX_SIZE = 10
    res = ali.post(url, {"files": [SimpleUploadedFile("big.png", PNG, "image/png")]}, format="multipart")
    assert res.status_code == 400 and "حجم" in res.data["message"]
    assert ali.post(url, {}, format="multipart").status_code == 400


def test_attachment_linked_to_own_report(admin_client, finance, standard_user, reza):
    task = create(admin_client, finance)
    url = f"{TASKS}/{task['id']}"
    ali, rez = client_for(standard_user), client_for(reza)
    report_id = ali.post(f"{url}/reports", {"body": "گزارش"}, format="json").data["id"]
    png = SimpleUploadedFile("photo.png", PNG, "image/png")
    assert rez.post(f"{url}/attachments", {"files": [png], "report_id": report_id}, format="multipart").status_code == 403
    png = SimpleUploadedFile("photo.png", PNG, "image/png")
    assert ali.post(f"{url}/attachments", {"files": [png], "report_id": report_id}, format="multipart").status_code == 201
    reports = ali.get(f"{url}/reports").data
    assert reports[0]["attachments"][0]["original_name"] == "photo.png"


def test_failed_attachment_leaves_no_orphan_files(admin_client, finance, standard_user, settings, monkeypatch):
    """اگر ثبت دومین فایل در دیتابیس شکست بخورد، فایل اول هم از دیسک پاک می‌شود و رکوردی نمی‌ماند."""
    from apps.tasks import services
    from apps.tasks.models import TaskAttachment

    task = Task.objects.get(pk=create(admin_client, finance)["id"])
    real_create = TaskAttachment.objects.create
    calls = {"n": 0}

    def flaky_create(**kw):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("خطای شبیه‌سازی‌شده دیتابیس")
        return real_create(**kw)

    monkeypatch.setattr(TaskAttachment.objects, "create", flaky_create)
    with pytest.raises(RuntimeError):
        services.add_attachments(
            actor=standard_user, request=None, task=task,
            uploads=[SimpleUploadedFile("a.png", PNG, "image/png"), SimpleUploadedFile("b.pdf", PDF, "application/pdf")],
        )
    assert TaskAttachment.objects.count() == 0
    media = settings.MEDIA_ROOT
    assert not any(p.is_file() for p in media.rglob("*"))


# ---------------------------------------------------------------- فیلتر و مرتب‌سازی


def test_filters_and_ordering(admin_client, finance, sales, standard_user):
    a = create(admin_client, finance, title="فوری مالی", priority="urgent", due_at=future(1))
    b = create(admin_client, sales, title="عادی فروش", priority="low", due_at=future(10))
    c = create(admin_client, finance, title="شخصی علی", assignment_type="users", assignee_ids=[standard_user.id])
    Task.objects.filter(pk=b["id"]).update(due_at=timezone.now() - timedelta(days=1))

    def ids(**q):
        return [t["id"] for t in admin_client.get(TASKS, q).data["results"]]

    assert set(ids(project=finance.id)) == {a["id"], c["id"]}
    assert ids(priority="urgent") == [a["id"]]
    assert ids(overdue="true") == [b["id"]]
    assert ids(search="شخصی") == [c["id"]]
    assert set(ids(assignee=standard_user.id)) == {a["id"], c["id"]}  # تسک پروژه‌ای مالی + تسک شخصی
    assert ids(ordering="-priority")[0] == a["id"]
    assert ids(status="new,approved", project=sales.id) == [b["id"]]
    assert admin_client.get(TASKS, {"due_from": "bad"}).status_code == 400
    assert admin_client.get(TASKS, {"page_size": 1}).data["total_pages"] == 3

    card = next(t for t in admin_client.get(TASKS).data["results"] if t["id"] == b["id"])
    assert card["is_overdue"] is True


def test_meta_and_project_activity(admin_client, finance, user_client):
    meta = user_client.get(f"{TASKS}/meta").data
    assert [s["value"] for s in meta["statuses"]] == ["new", "in_progress", "done_by_user", "approved", "returned"]
    assert ".pdf" in meta["allowed_extensions"]
    create(admin_client, finance, title="تسک فعالیت")
    activity = user_client.get(f"/api/v1/projects/{finance.id}/activity").data
    assert activity[0]["action"] == "task.created"
    assert activity[0]["action_label"] == "ایجاد تسک"


def test_dashboard_task_stats(admin_client, finance, standard_user):
    t = create(admin_client, finance, due_at=future())
    Task.objects.filter(pk=t["id"]).update(due_at=timezone.now() - timedelta(hours=2))
    u = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    ali = client_for(standard_user)
    ali.post(f"{TASKS}/{u['id']}/status", {"status": "in_progress"}, format="json")
    ali.post(f"{TASKS}/{u['id']}/status", {"status": "done_by_user", "report": "تمام"}, format="json")

    admin = admin_client.get("/api/v1/reports/dashboard").data["tasks"]
    assert admin["overdue"] == 1
    assert admin["by_status"]["done_by_user"] == 1
    assert [x["id"] for x in admin["awaiting_approval"]] == [u["id"]]

    mine = ali.get("/api/v1/reports/dashboard").data["tasks"]
    assert {x["id"] for x in mine["mine"]} == {t["id"]}  # تسک done_by_user دیگر در «کارهای من» نیست
    assert "awaiting_approval" not in mine


def test_finished_directly_from_new_notifies_admin_list(admin_client, finance, standard_user):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    res = client_for(standard_user).post(f"{TASKS}/{task['id']}/status", {"status": "done_by_user"}, format="json")
    assert res.status_code == 200 and res.data["status"] == "done_by_user" and res.data["progress"] == 100
    waiting = admin_client.get("/api/v1/reports/dashboard").data["tasks"]["awaiting_approval"]
    assert [t["id"] for t in waiting] == [task["id"]]
    assert admin_client.get(f"{TASKS}/awaiting-count").data == {"count": 1}
    assert client_for(standard_user).get(f"{TASKS}/awaiting-count").data == {"count": 0}


def test_report_has_work_date_and_author(admin_client, finance, standard_user):
    task = create(admin_client, finance, assignment_type="users", assignee_ids=[standard_user.id])
    url = f"{TASKS}/{task['id']}/reports"
    ali = client_for(standard_user)
    today = timezone.localdate()
    yesterday = today - timedelta(days=1)

    res = ali.post(url, {"body": "نصب دوربین طبقه دوم", "work_date": yesterday.isoformat()}, format="json")
    assert res.status_code == 201
    assert res.data["work_date"] == yesterday.isoformat()
    assert res.data["author"]["full_name"] == "علی رضایی"

    # بدون تاریخ: امروز
    assert ali.post(url, {"body": "کابل‌کشی"}, format="json").data["work_date"] == today.isoformat()

    future_res = ali.post(url, {"body": "x", "work_date": (today + timedelta(days=1)).isoformat()}, format="json")
    assert future_res.status_code == 400 and "work_date" in future_res.data["fields"]
    early = ali.post(url, {"body": "x", "work_date": "2026-01-01"}, format="json")
    assert early.status_code == 400 and "work_date" in early.data["fields"]

    card = ali.get(TASKS).data["results"][0]
    assert card["last_report"]["work_date"] == today.isoformat()
