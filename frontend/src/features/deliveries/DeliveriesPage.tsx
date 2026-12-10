import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import { useAuth } from "@/app/auth";
import {
  Button, Card, ConfirmModal, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, Textarea,
} from "@/components/ui";
import { JalaliDateInput } from "@/components/ui/JalaliDateInput";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage, type FieldErrors, type Paginated } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatDay, todayIso } from "@/lib/date";
import { formatNumber, toEnDigits, toFaDigits } from "@/lib/digits";
import type { Delivery } from "@/lib/types";

import { DeliveryStatusBadge, formatQuantity, useActiveUsers, useProjects } from "./shared";

const STATUS_OPTIONS = [
  ["", "همه وضعیت‌ها"],
  ["pending", "در انتظار تأیید"],
  ["confirmed", "دریافت تأیید شد"],
  ["rejected", "دریافت نشده"],
] as const;

/**
 * کالاهای تحویلی. مدیر کالا ثبت می‌کند و تحویل‌گیرنده را مشخص می‌کند؛ تحویل‌گیرنده دریافت را تأیید
 * یا اعلام می‌کند که نرسیده است. کاربر عادی فقط کالاهای خودش را می‌بیند.
 */
export function DeliveriesPage() {
  const { can, me } = useAuth();
  const manage = can("delivery.manage");
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? "1") || 1;
  const scope = manage ? (params.get("scope") ?? "all") : "mine";
  const filters = { q: params.get("q") ?? "", status: params.get("status") ?? "", project: params.get("project") ?? "" };
  const [editing, setEditing] = useState<Delivery | "new" | null>(null);
  const [deleting, setDeleting] = useState<Delivery | null>(null);
  const [rejecting, setRejecting] = useState<Delivery | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const projects = useProjects();

  const list = useQuery({
    queryKey: ["deliveries", "list", scope, filters, page],
    queryFn: () => api.get<Paginated<Delivery>>("deliveries", { ...filters, scope, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["deliveries"] });

  const confirm = useMutation({
    mutationFn: (d: Delivery) => api.post<Delivery>(`deliveries/${d.id}/confirm`, {}),
    onSuccess: () => {
      toast.success("دریافت کالا تأیید شد.");
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (d: Delivery) => api.delete(`deliveries/${d.id}`),
    onSuccess: () => {
      toast.success("تحویل حذف شد.");
      setDeleting(null);
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: key !== "page" });
  }

  return (
    <div>
      <PageHeader
        title="کالاهای تحویلی"
        description={list.data ? `${formatNumber(list.data.count)} مورد` : undefined}
        actions={manage && <Button onClick={() => setEditing("new")}>ثبت تحویل کالا</Button>}
      />

      {manage && (
        <div className="mb-4 flex rounded-lg border border-slate-300 p-0.5 sm:w-fit dark:border-slate-700" role="tablist">
          {([["all", "همه تحویل‌ها"], ["mine", "کالاهای تحویلی به من"]] as const).map(([v, label]) => (
            <button
              key={v}
              role="tab"
              aria-selected={scope === v}
              className={cn("flex-1 whitespace-nowrap rounded-md px-4 py-1.5 text-sm", scope === v ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-400")}
              onClick={() => setParam("scope", v === "all" ? "" : v)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <Input
          placeholder="جستجوی نام کالا…"
          className="min-w-48 flex-1"
          defaultValue={filters.q}
          onChange={(e) => setParam("q", e.target.value)}
          aria-label="جستجو"
        />
        <Select value={filters.status} onChange={(e) => setParam("status", e.target.value)} aria-label="وضعیت">
          {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        {manage && (
          <Select value={filters.project} onChange={(e) => setParam("project", e.target.value)} aria-label="پروژه">
            <option value="">همه پروژه‌ها</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        )}
      </Card>

      {list.isLoading && <Skeleton className="h-48" />}
      {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
      {list.data?.results.length === 0 && (
        <EmptyState
          title={
            filters.q || filters.status || filters.project
              ? "موردی با این فیلترها پیدا نشد"
              : scope === "mine" ? "کالایی به شما تحویل نشده است" : "هنوز تحویلی ثبت نشده است"
          }
          action={manage && scope === "all" ? <Button onClick={() => setEditing("new")}>ثبت تحویل کالا</Button> : undefined}
        />
      )}

      <div className="space-y-3">
        {list.data?.results.map((d) => {
          const mine = d.recipient.id === me?.id;
          return (
            <Card key={d.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">
                    <bdi>{d.item_name}</bdi> <span className="font-normal text-slate-500">— {formatQuantity(d)}</span>
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    تحویل به <span className="font-medium text-slate-800 dark:text-slate-200">{d.recipient.full_name}</span>
                    {" "}در {formatDay(d.delivered_on)}
                    {d.project && <> · پروژه {d.project.name}</>}
                  </p>
                  {d.description && <p className="mt-1 text-sm text-slate-500">{d.description}</p>}
                  <p className="mt-1 text-xs text-slate-400">ثبت توسط {d.delivered_by.full_name}</p>
                  {d.responded_at && (
                    <p className="mt-2 text-xs text-slate-500">
                      پاسخ تحویل‌گیرنده: {formatDateTime(d.responded_at)}
                      {d.response_note && <span className="block text-sm text-slate-700 dark:text-slate-300">«{d.response_note}»</span>}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <DeliveryStatusBadge status={d.status} label={d.status_label} />
                  <div className="flex flex-wrap gap-2">
                    {mine && d.status === "pending" && (
                      <>
                        <Button size="sm" loading={confirm.isPending && confirm.variables?.id === d.id} onClick={() => confirm.mutate(d)}>
                          ✓ دریافت کردم
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setRejecting(d)}>دریافت نکردم</Button>
                      </>
                    )}
                    {manage && d.status !== "confirmed" && (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => setEditing(d)}>ویرایش</Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(d)}>حذف</Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {list.data && list.data.total_pages > 1 && (
        <Pagination page={page} totalPages={list.data.total_pages} onChange={(p) => setParam("page", String(p))} />
      )}

      {editing && <DeliveryForm delivery={editing === "new" ? null : editing} onClose={() => setEditing(null)} defaultProject={filters.project} />}
      {rejecting && <RejectModal delivery={rejecting} onClose={() => setRejecting(null)} />}
      <ConfirmModal
        open={!!deleting}
        title="حذف تحویل"
        message={deleting ? `تحویل «${deleting.item_name}» به ${deleting.recipient.full_name} حذف شود؟` : ""}
        confirmLabel="حذف"
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function DeliveryForm({ delivery, onClose, defaultProject }: { delivery: Delivery | null; onClose: () => void; defaultProject: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const users = useActiveUsers();
  const projects = useProjects();
  const [form, setForm] = useState({
    item_name: delivery?.item_name ?? "",
    quantity: delivery ? toFaDigits(delivery.quantity) : "",
    unit: delivery?.unit ?? "عدد",
    description: delivery?.description ?? "",
    recipient_id: delivery ? String(delivery.recipient.id) : "",
    project_id: delivery?.project ? String(delivery.project.id) : defaultProject,
    delivered_on: (delivery?.delivered_on ?? todayIso()) as string | null,
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        quantity: toEnDigits(form.quantity).replace("٫", ".").replace(/,/g, ""),
        recipient_id: Number(form.recipient_id),
        project_id: form.project_id ? Number(form.project_id) : null,
      };
      return delivery ? api.patch(`deliveries/${delivery.id}`, body) : api.post("deliveries", body);
    },
    onSuccess: () => {
      toast.success(delivery ? "تحویل ویرایش شد." : "تحویل ثبت شد و برای تأیید به تحویل‌گیرنده فرستاده شد.");
      qc.invalidateQueries({ queryKey: ["deliveries"] });
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const local: FieldErrors = {};
    if (!form.item_name.trim()) local.item_name = ["نام کالا الزامی است."];
    const qty = Number(toEnDigits(form.quantity).replace("٫", ".").replace(/,/g, ""));
    if (!(qty > 0)) local.quantity = ["مقدار باید بیشتر از صفر باشد."];
    if (!form.recipient_id) local.recipient_id = ["تحویل‌گیرنده را انتخاب کنید."];
    if (!form.delivered_on) local.delivered_on = ["تاریخ تحویل الزامی است."];
    setErrors(local);
    if (!Object.keys(local).length) save.mutate();
  }

  return (
    <Modal
      open
      title={delivery ? "ویرایش تحویل کالا" : "ثبت تحویل کالا"}
      onClose={onClose}
      footer={<><Button type="submit" form="delivery-form" loading={save.isPending}>ذخیره</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="delivery-form" onSubmit={submit} className="space-y-4" noValidate>
        {delivery?.status === "rejected" && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            تحویل‌گیرنده اعلام کرده کالا را دریافت نکرده است: «{delivery.response_note}». پس از ذخیره، دوباره برای تأیید فرستاده می‌شود.
          </p>
        )}
        <Field label="نام کالا" error={errors.item_name}>
          {(id) => <Input id={id} value={form.item_name} onChange={(e) => setForm({ ...form, item_name: e.target.value })} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="مقدار" error={errors.quantity}>
            {(id) => <Input id={id} inputMode="decimal" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />}
          </Field>
          <Field label="واحد" error={errors.unit} hint="مثلاً عدد، متر، کارتن">
            {(id) => <Input id={id} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />}
          </Field>
        </div>
        <Field label="تحویل‌گیرنده" error={errors.recipient_id}>
          {(id) => (
            <Select id={id} className="w-full" value={form.recipient_id} onChange={(e) => setForm({ ...form, recipient_id: e.target.value })}>
              <option value="">انتخاب کاربر…</option>
              {users.data?.results.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.username})</option>)}
            </Select>
          )}
        </Field>
        <Field label="پروژه (اختیاری)" error={errors.project_id}>
          {(id) => (
            <Select id={id} className="w-full" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
              <option value="">بدون پروژه</option>
              {projects.data?.filter((p) => p.is_active || String(p.id) === form.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="تاریخ تحویل" error={errors.delivered_on}>
          {(id) => <JalaliDateInput id={id} label="تاریخ تحویل" value={form.delivered_on} invalid={!!errors.delivered_on} onChange={(v) => setForm({ ...form, delivered_on: v })} />}
        </Field>
        <Field label="توضیحات (اختیاری)" error={errors.description}>
          {(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
        </Field>
      </form>
    </Modal>
  );
}

function RejectModal({ delivery, onClose }: { delivery: Delivery; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string[] | undefined>();
  const reject = useMutation({
    mutationFn: () => api.post(`deliveries/${delivery.id}/reject`, { note }),
    onSuccess: () => {
      toast.success("به مدیر اطلاع داده شد.");
      qc.invalidateQueries({ queryKey: ["deliveries"] });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Modal
      open
      title="اعلام عدم دریافت"
      onClose={onClose}
      footer={
        <>
          <Button
            variant="danger"
            loading={reject.isPending}
            onClick={() => (note.trim() ? reject.mutate() : setError(["توضیح الزامی است."]))}
          >
            ثبت
          </Button>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
        </>
      }
    >
      <p className="mb-3 text-sm">«{delivery.item_name}» — {formatQuantity(delivery)}</p>
      <Field label="چه مشکلی پیش آمده؟" error={error}>
        {(id) => <Textarea id={id} value={note} placeholder="مثلاً فقط نیمی از کالا رسید" onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Modal>
  );
}
