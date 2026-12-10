import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import { useAuth } from "@/app/auth";
import {
  Button, Card, ConfirmModal, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, Textarea,
} from "@/components/ui";
import { JalaliDateInput } from "@/components/ui/JalaliDateInput";
import { useToast } from "@/components/ui/toast";
import { useActiveUsers, useProjects } from "@/features/deliveries/shared";
import { api, ApiError, errorMessage, type FieldErrors, type Paginated } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDay, formatDayLong, todayIso } from "@/lib/date";
import { formatNumber, toEnDigits } from "@/lib/digits";
import type { Payment, PaymentMethod } from "@/lib/types";

const METHODS: [PaymentMethod, string][] = [
  ["transfer", "کارت به کارت / انتقال بانکی"],
  ["cash", "نقدی"],
  ["cheque", "چک"],
  ["other", "سایر"],
];

export function formatToman(amount: number): string {
  return `${formatNumber(amount)} تومان`;
}

/** «۱٬۲۵۰٬۰۰۰» یا «1250000» → 1250000 */
function parseAmount(value: string): number {
  return Number(toEnDigits(value).replace(/[^\d]/g, ""));
}

type PaymentList = Paginated<Payment> & { total: number };

/**
 * مالی: مدیر ثبت می‌کند چه مبلغی، چه روزی و بابت چه به کدام کاربر داده شده؛
 * هر کاربر پرداخت‌هایی را که به خودش شده و جمع آن‌ها را می‌بیند.
 */
export function FinancePage() {
  const { can } = useAuth();
  const manage = can("finance.manage");
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? "1") || 1;
  const scope = manage ? (params.get("scope") ?? "all") : "mine";
  const filters = {
    q: params.get("q") ?? "",
    recipient: params.get("recipient") ?? "",
    project: params.get("project") ?? "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
  };
  const [editing, setEditing] = useState<Payment | "new" | null>(null);
  const [deleting, setDeleting] = useState<Payment | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const users = useActiveUsers(manage);
  const projects = useProjects();

  const list = useQuery({
    queryKey: ["payments", "list", scope, filters, page],
    queryFn: () => api.get<PaymentList>("payments", { ...filters, scope, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ["payments", "summary"],
    queryFn: () => api.get<{ recipient: { id: number; full_name: string }; total: number }[]>("payments/summary"),
    enabled: manage && scope === "all",
  });

  const remove = useMutation({
    mutationFn: (p: Payment) => api.delete(`payments/${p.id}`),
    onSuccess: () => {
      toast.success("پرداخت حذف شد.");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["payments"] });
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

  const filtered = Object.values(filters).some(Boolean);

  return (
    <div>
      <PageHeader
        title={manage ? "مالی" : "مالی — پرداخت‌های من"}
        description={manage ? "پرداخت‌هایی که به کاربران شده است" : "مبالغی که به شما پرداخت شده است"}
        actions={manage && <Button onClick={() => setEditing("new")}>ثبت پرداخت</Button>}
      />

      {manage && (
        <div className="mb-4 flex rounded-lg border border-slate-300 p-0.5 sm:w-fit dark:border-slate-700" role="tablist">
          {([["all", "همه پرداخت‌ها"], ["mine", "پرداخت‌های به من"]] as const).map(([v, label]) => (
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

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-1">
          <p className="text-sm text-slate-500">{filtered ? "جمع پرداخت‌ها با این فیلترها" : scope === "mine" ? "جمع کل دریافتی شما" : "جمع کل پرداخت‌ها"}</p>
          <p className="mt-2 text-2xl font-bold text-brand-700 dark:text-brand-300" data-testid="payments-total">
            {list.data ? formatToman(list.data.total) : "…"}
          </p>
          <p className="mt-1 text-xs text-slate-400">{list.data ? `${formatNumber(list.data.count)} پرداخت` : ""}</p>
        </Card>
        {manage && scope === "all" && (
          <Card className="p-5 lg:col-span-2">
            <p className="mb-2 text-sm text-slate-500">جمع به تفکیک افراد</p>
            {summary.data?.length === 0 && <p className="text-sm text-slate-400">هنوز پرداختی ثبت نشده است.</p>}
            <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {summary.data?.slice(0, 8).map((r) => (
                <li key={r.recipient.id}>
                  <button
                    type="button"
                    className="flex w-full justify-between gap-2 rounded px-1 py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                    onClick={() => setParam("recipient", String(r.recipient.id))}
                  >
                    <span className="truncate">{r.recipient.full_name}</span>
                    <span className="shrink-0 font-medium">{formatToman(r.total)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <Input placeholder="جستجو در «بابت»…" className="min-w-48 flex-1" defaultValue={filters.q} onChange={(e) => setParam("q", e.target.value)} aria-label="جستجو" />
        {manage && scope === "all" && (
          <Select value={filters.recipient} onChange={(e) => setParam("recipient", e.target.value)} aria-label="دریافت‌کننده">
            <option value="">همه افراد</option>
            {users.data?.results.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </Select>
        )}
        {manage && (
          <Select value={filters.project} onChange={(e) => setParam("project", e.target.value)} aria-label="پروژه">
            <option value="">همه پروژه‌ها</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        )}
        <div>
          <p className="mb-1 text-xs text-slate-500">از تاریخ</p>
          <JalaliDateInput label="از تاریخ" value={filters.from || null} allowEmpty onChange={(v) => setParam("from", v ?? "")} />
        </div>
        <div>
          <p className="mb-1 text-xs text-slate-500">تا تاریخ</p>
          <JalaliDateInput label="تا تاریخ" value={filters.to || null} allowEmpty onChange={(v) => setParam("to", v ?? "")} />
        </div>
        {filtered && <Button variant="ghost" size="sm" onClick={() => setParams(scope === "mine" && manage ? { scope: "mine" } : {})}>پاک کردن فیلترها</Button>}
      </Card>

      {list.isLoading && <Skeleton className="h-48" />}
      {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
      {list.data?.results.length === 0 && (
        <EmptyState
          title={filtered ? "پرداختی با این فیلترها پیدا نشد" : scope === "mine" ? "هنوز پرداختی به شما ثبت نشده است" : "هنوز پرداختی ثبت نشده است"}
          action={manage && scope === "all" && !filtered ? <Button onClick={() => setEditing("new")}>ثبت پرداخت</Button> : undefined}
        />
      )}

      {!!list.data?.results.length && (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 text-start font-medium">تاریخ</th>
                {scope !== "mine" && <th className="px-4 py-3 text-start font-medium">دریافت‌کننده</th>}
                <th className="px-4 py-3 text-start font-medium">مبلغ</th>
                <th className="px-4 py-3 text-start font-medium">بابت</th>
                <th className="px-4 py-3 text-start font-medium">روش</th>
                <th className="px-4 py-3 text-start font-medium">پروژه</th>
                {manage && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.data.results.map((p) => (
                <tr key={p.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3" title={formatDayLong(p.paid_on)}>{formatDay(p.paid_on)}</td>
                  {scope !== "mine" && <td className="px-4 py-3">{p.recipient.full_name}</td>}
                  <td className="whitespace-nowrap px-4 py-3 font-semibold">{formatToman(p.amount)}</td>
                  <td className="px-4 py-3">
                    <p>{p.reason}</p>
                    {p.note && <p className="mt-0.5 text-xs text-slate-500">{p.note}</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{p.method_label}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{p.project?.name ?? "—"}</td>
                  {manage && (
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>ویرایش</Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(p)}>حذف</Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {list.data && list.data.total_pages > 1 && (
        <Pagination page={page} totalPages={list.data.total_pages} onChange={(p) => setParam("page", String(p))} />
      )}

      {editing && <PaymentForm payment={editing === "new" ? null : editing} defaults={filters} onClose={() => setEditing(null)} />}
      <ConfirmModal
        open={!!deleting}
        title="حذف پرداخت"
        message={deleting ? `پرداخت ${formatToman(deleting.amount)} به ${deleting.recipient.full_name} بابت «${deleting.reason}» حذف شود؟` : ""}
        confirmLabel="حذف"
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function PaymentForm({ payment, defaults, onClose }: { payment: Payment | null; defaults: { recipient: string; project: string }; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const users = useActiveUsers();
  const projects = useProjects();
  const [form, setForm] = useState({
    recipient_id: payment ? String(payment.recipient.id) : defaults.recipient,
    amount: payment ? formatNumber(payment.amount) : "",
    paid_on: (payment?.paid_on ?? todayIso()) as string | null,
    reason: payment?.reason ?? "",
    method: (payment?.method ?? "transfer") as PaymentMethod,
    project_id: payment?.project ? String(payment.project.id) : defaults.project,
    note: payment?.note ?? "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        amount: parseAmount(form.amount),
        recipient_id: Number(form.recipient_id),
        project_id: form.project_id ? Number(form.project_id) : null,
      };
      return payment ? api.patch(`payments/${payment.id}`, body) : api.post("payments", body);
    },
    onSuccess: () => {
      toast.success(payment ? "پرداخت ویرایش شد." : "پرداخت ثبت شد و در پنل دریافت‌کننده نمایش داده می‌شود.");
      qc.invalidateQueries({ queryKey: ["payments"] });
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
    if (!form.recipient_id) local.recipient_id = ["دریافت‌کننده را انتخاب کنید."];
    if (!(parseAmount(form.amount) > 0)) local.amount = ["مبلغ را وارد کنید."];
    if (!form.paid_on) local.paid_on = ["تاریخ پرداخت الزامی است."];
    if (!form.reason.trim()) local.reason = ["بابت پرداخت را بنویسید."];
    setErrors(local);
    if (!Object.keys(local).length) save.mutate();
  }

  const amount = parseAmount(form.amount);
  return (
    <Modal
      open
      title={payment ? "ویرایش پرداخت" : "ثبت پرداخت"}
      onClose={onClose}
      footer={<><Button type="submit" form="payment-form" loading={save.isPending}>ذخیره</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="payment-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="پرداخت به" error={errors.recipient_id}>
          {(id) => (
            <Select id={id} className="w-full" value={form.recipient_id} onChange={(e) => setForm({ ...form, recipient_id: e.target.value })}>
              <option value="">انتخاب کاربر…</option>
              {users.data?.results.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.username})</option>)}
            </Select>
          )}
        </Field>
        <Field label="مبلغ (تومان)" error={errors.amount} hint={amount > 0 ? formatToman(amount) : undefined}>
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              value={form.amount}
              onChange={(e) => {
                const n = parseAmount(e.target.value);
                setForm({ ...form, amount: n ? formatNumber(n) : "" });
              }}
            />
          )}
        </Field>
        <Field label="تاریخ پرداخت" error={errors.paid_on}>
          {(id) => <JalaliDateInput id={id} label="تاریخ پرداخت" value={form.paid_on} invalid={!!errors.paid_on} onChange={(v) => setForm({ ...form, paid_on: v })} />}
        </Field>
        <Field label="بابت" error={errors.reason} hint="مثلاً حقوق آذر، تنخواه خرید کابل، ایاب و ذهاب">
          {(id) => <Input id={id} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="روش پرداخت" error={errors.method}>
            {(id) => (
              <Select id={id} className="w-full" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMethod })}>
                {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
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
        </div>
        <Field label="توضیحات (اختیاری)" error={errors.note}>
          {(id) => <Textarea id={id} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}
        </Field>
      </form>
    </Modal>
  );
}
