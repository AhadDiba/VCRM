import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import {
  Badge, Button, Card, Checkbox, ConfirmModal, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Skeleton, Textarea,
} from "@/components/ui";
import { JalaliDateTimeInput } from "@/components/ui/JalaliDateTimeInput";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage, type FieldErrors, type Paginated } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import type { Announcement } from "@/lib/types";

export function AnnouncementsAdminPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const [deleting, setDeleting] = useState<Announcement | null>(null);

  const list = useQuery({
    queryKey: ["announcements", "admin", page],
    queryFn: () => api.get<Paginated<Announcement>>("announcements", { scope: "all", page }),
    placeholderData: keepPreviousData,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["announcements"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const pin = useMutation({
    mutationFn: (a: Announcement) => api.post<Announcement>(`announcements/${a.id}/pin`, { is_pinned: !a.is_pinned }),
    onSuccess: (a) => { toast.success(a.is_pinned ? "اعلان سنجاق شد." : "سنجاق اعلان برداشته شد."); invalidate(); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (a: Announcement) => api.delete(`announcements/${a.id}`),
    onSuccess: () => { toast.success("اعلان حذف شد."); setDeleting(null); invalidate(); },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div>
      <PageHeader title="اعلانات عمومی" description="اعلان‌های فعال در داشبورد همه کاربران نمایش داده می‌شوند." actions={<Button onClick={() => setEditing("new")}>اعلان جدید</Button>} />
      <Card>
        {list.isLoading && <div className="p-4"><Skeleton className="h-32" /></div>}
        {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
        {list.data?.results.length === 0 && <EmptyState title="هنوز اعلانی ثبت نشده است" action={<Button onClick={() => setEditing("new")}>ایجاد اولین اعلان</Button>} />}
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {list.data?.results.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{a.title}</h3>
                  {a.is_pinned && <Badge tone="brand">سنجاق‌شده</Badge>}
                  {a.is_active ? <Badge tone="green">فعال</Badge> : <Badge tone="amber">{new Date(a.publish_at) > new Date() ? "زمان‌بندی‌شده" : "منقضی"}</Badge>}
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-slate-400">{a.body}</p>
                <p className="mt-2 text-xs text-slate-500">
                  {a.author_name} · انتشار: {formatDateTime(a.publish_at)}
                  {a.expire_at && <> · انقضا: {formatDateTime(a.expire_at)}</>}
                </p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => pin.mutate(a)}>{a.is_pinned ? "برداشتن سنجاق" : "سنجاق"}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>ویرایش</Button>
                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setDeleting(a)}>حذف</Button>
              </div>
            </li>
          ))}
        </ul>
        {list.data && <Pagination page={list.data.page} totalPages={list.data.total_pages} onChange={setPage} />}
      </Card>
      {editing && <AnnouncementForm item={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={invalidate} />}
      <ConfirmModal
        open={deleting !== null}
        title="حذف اعلان"
        message={`اعلان «${deleting?.title ?? ""}» از فهرست حذف می‌شود.`}
        confirmLabel="حذف"
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function AnnouncementForm({ item, onClose, onSaved }: { item: Announcement | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    title: item?.title ?? "",
    body: item?.body ?? "",
    is_pinned: item?.is_pinned ?? false,
    publish_at: item?.publish_at ?? new Date().toISOString(),
    expire_at: item?.expire_at ?? null,
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: () => (item ? api.patch(`announcements/${item.id}`, form) : api.post("announcements", form)),
    onSuccess: () => { toast.success("اعلان ذخیره شد."); onSaved(); onClose(); },
    onError: (err) => { if (err instanceof ApiError) setErrors(err.fields); toast.error(errorMessage(err)); },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const local: FieldErrors = {};
    if (!form.title.trim()) local.title = ["عنوان الزامی است."];
    if (!form.body.trim()) local.body = ["متن اعلان الزامی است."];
    if (!form.publish_at) local.publish_at = ["تاریخ انتشار معتبر نیست."];
    if (form.expire_at && form.publish_at && new Date(form.expire_at) <= new Date(form.publish_at)) {
      local.expire_at = ["زمان انقضا باید بعد از زمان انتشار باشد."];
    }
    setErrors(local);
    if (!Object.keys(local).length) save.mutate();
  }

  return (
    <Modal
      open
      size="lg"
      title={item ? "ویرایش اعلان" : "اعلان جدید"}
      onClose={onClose}
      footer={<><Button type="submit" form="ann-form" loading={save.isPending}>ذخیره</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="ann-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="عنوان" error={errors.title}>
          {(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
        </Field>
        <Field label="متن" error={errors.body}>
          {(id) => <Textarea id={id} rows={6} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}
        </Field>
        <Field label="زمان انتشار" error={errors.publish_at}>
          {(id) => <JalaliDateTimeInput id={id} value={form.publish_at} onChange={(v) => setForm({ ...form, publish_at: v ?? "" })} />}
        </Field>
        <Field label="زمان انقضا (اختیاری)" error={errors.expire_at} hint="پس از این زمان اعلان خودکار از داشبورد حذف می‌شود.">
          {(id) => <JalaliDateTimeInput id={id} allowEmpty value={form.expire_at} onChange={(v) => setForm({ ...form, expire_at: v })} />}
        </Field>
        <Checkbox label="سنجاق در بالای فهرست" checked={form.is_pinned} onChange={(v) => setForm({ ...form, is_pinned: v })} />
      </form>
    </Modal>
  );
}
