import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import { useAuth } from "@/app/auth";
import {
  Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, Textarea,
} from "@/components/ui";
import { JalaliDateInput } from "@/components/ui/JalaliDateInput";
import { useToast } from "@/components/ui/toast";
import { useActiveUsers, useProjects } from "@/features/deliveries/shared";
import { api, ApiError, errorMessage, type FieldErrors, type Paginated } from "@/lib/api";
import { formatDay, todayIso } from "@/lib/date";
import { formatNumber } from "@/lib/digits";
import type { Tool, ToolHandover } from "@/lib/types";

/** مسیر /tools: مدیر ابزارها را مدیریت می‌کند؛ بقیه ابزارهایی را که تحویلشان است می‌بینند. */
export function ToolsRoute() {
  const { can } = useAuth();
  return can("tool.manage") ? <ToolsPage /> : <MyToolsPage />;
}

const STATUS_OPTIONS = [
  ["", "همه ابزارها"],
  ["available", "در انبار (آزاد)"],
  ["handed", "تحویل‌شده"],
  ["inactive", "غیرفعال"],
] as const;

function ToolsPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? "1") || 1;
  const filters = { q: params.get("q") ?? "", status: params.get("status") ?? "", project: params.get("project") ?? "" };
  const projects = useProjects();
  const [editing, setEditing] = useState<Tool | "new" | null>(null);
  const [handing, setHanding] = useState<Tool | null>(null);
  const [returning, setReturning] = useState<Tool | null>(null);
  const [history, setHistory] = useState<Tool | null>(null);

  const list = useQuery({
    queryKey: ["tools", "list", filters, page],
    queryFn: () => api.get<Paginated<Tool>>("tools", { ...filters, page, page_size: 20 }),
    placeholderData: keepPreviousData,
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
        title="ابزار"
        description={list.data ? `${formatNumber(list.data.count)} ابزار` : undefined}
        actions={<Button onClick={() => setEditing("new")}>تعریف ابزار</Button>}
      />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <Input placeholder="جستجوی نام یا کد…" className="min-w-48 flex-1" defaultValue={filters.q} onChange={(e) => setParam("q", e.target.value)} aria-label="جستجو" />
        <Select value={filters.status} onChange={(e) => setParam("status", e.target.value)} aria-label="وضعیت">
          {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select value={filters.project} onChange={(e) => setParam("project", e.target.value)} aria-label="پروژه">
          <option value="">همه پروژه‌ها</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </Card>

      {list.isLoading && <Skeleton className="h-48" />}
      {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
      {list.data?.results.length === 0 && (
        <EmptyState title="ابزاری پیدا نشد" action={!filters.q && !filters.status && !filters.project ? <Button onClick={() => setEditing("new")}>تعریف ابزار</Button> : undefined} />
      )}

      {!!list.data?.results.length && (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 text-start font-medium">ابزار</th>
                <th className="px-4 py-3 text-start font-medium">وضعیت</th>
                <th className="px-4 py-3 text-start font-medium">تحویل</th>
                <th className="px-4 py-3 text-start font-medium">پروژه</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.data.results.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{t.name}</p>
                    {t.serial && <p className="ltr text-start text-xs text-slate-400">{t.serial}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {!t.is_active ? <Badge tone="red">غیرفعال</Badge> : t.current ? <Badge tone="brand">تحویل‌شده</Badge> : <Badge tone="green">در انبار</Badge>}
                  </td>
                  <td className="px-4 py-3">
                    {t.current ? (
                      <>
                        <p>{t.current.holder.full_name}</p>
                        <p className="text-xs text-slate-500">از {formatDay(t.current.handed_on)}</p>
                      </>
                    ) : "—"}
                  </td>
                  <td className="px-4 py-3">{t.current?.project.name ?? "—"}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      {t.current ? (
                        <Button size="sm" variant="secondary" onClick={() => setReturning(t)}>ثبت بازگشت</Button>
                      ) : (
                        t.is_active && <Button size="sm" onClick={() => setHanding(t)}>تحویل</Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setHistory(t)}>تاریخچه</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>ویرایش</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {list.data && list.data.total_pages > 1 && (
        <Pagination page={page} totalPages={list.data.total_pages} onChange={(p) => setParam("page", String(p))} />
      )}

      {editing && <ToolForm tool={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {handing && <HandoverModal tool={handing} defaultProject={filters.project} onClose={() => setHanding(null)} />}
      {returning && <ReturnModal tool={returning} onClose={() => setReturning(null)} />}
      {history && <HistoryModal tool={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function useSaved(message: string, onClose: () => void, setErrors?: (f: FieldErrors) => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return {
    onSuccess: () => {
      toast.success(message);
      qc.invalidateQueries({ queryKey: ["tools"] });
      onClose();
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && setErrors) setErrors(err.fields);
      toast.error(errorMessage(err));
    },
  };
}

function ToolForm({ tool, onClose }: { tool: Tool | null; onClose: () => void }) {
  const [form, setForm] = useState({
    name: tool?.name ?? "",
    serial: tool?.serial ?? "",
    description: tool?.description ?? "",
    is_active: tool?.is_active ?? true,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: () => (tool ? api.patch(`tools/${tool.id}`, form) : api.post("tools", form)),
    ...useSaved("ابزار ذخیره شد.", onClose, setErrors),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return setErrors({ name: ["نام ابزار الزامی است."] });
    save.mutate();
  }

  return (
    <Modal
      open
      title={tool ? `ویرایش ${tool.name}` : "تعریف ابزار"}
      onClose={onClose}
      footer={<><Button type="submit" form="tool-form" loading={save.isPending}>ذخیره</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="tool-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="نام ابزار" error={errors.name}>
          {(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="کد یا شماره سریال (اختیاری)" error={errors.serial} hint="اگر وارد شود باید یکتا باشد">
          {(id) => <Input id={id} dir="ltr" value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} />}
        </Field>
        <Field label="توضیحات (اختیاری)" error={errors.description}>
          {(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
        </Field>
        {tool && <Checkbox label="ابزار فعال است" checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} />}
      </form>
    </Modal>
  );
}

function HandoverModal({ tool, defaultProject, onClose }: { tool: Tool; defaultProject: string; onClose: () => void }) {
  const users = useActiveUsers();
  const projects = useProjects();
  const [form, setForm] = useState({ holder_id: "", project_id: defaultProject, handed_on: todayIso() as string | null, note: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: () =>
      api.post(`tools/${tool.id}/handover`, { ...form, holder_id: Number(form.holder_id), project_id: Number(form.project_id) }),
    ...useSaved(`«${tool.name}» تحویل شد.`, onClose, setErrors),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const local: FieldErrors = {};
    if (!form.holder_id) local.holder_id = ["تحویل‌گیرنده را انتخاب کنید."];
    if (!form.project_id) local.project_id = ["پروژه را انتخاب کنید."];
    if (!form.handed_on) local.handed_on = ["تاریخ تحویل الزامی است."];
    setErrors(local);
    if (!Object.keys(local).length) save.mutate();
  }

  return (
    <Modal
      open
      title={`تحویل ${tool.name}`}
      onClose={onClose}
      footer={<><Button type="submit" form="handover-form" loading={save.isPending}>ثبت تحویل</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="handover-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="تحویل به" error={errors.holder_id}>
          {(id) => (
            <Select id={id} className="w-full" value={form.holder_id} onChange={(e) => setForm({ ...form, holder_id: e.target.value })}>
              <option value="">انتخاب کاربر…</option>
              {users.data?.results.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.username})</option>)}
            </Select>
          )}
        </Field>
        <Field label="پروژه" error={errors.project_id}>
          {(id) => (
            <Select id={id} className="w-full" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
              <option value="">انتخاب پروژه…</option>
              {projects.data?.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="تاریخ تحویل" error={errors.handed_on}>
          {(id) => <JalaliDateInput id={id} label="تاریخ تحویل" value={form.handed_on} invalid={!!errors.handed_on} onChange={(v) => setForm({ ...form, handed_on: v })} />}
        </Field>
        <Field label="توضیح (اختیاری)" error={errors.note}>
          {(id) => <Textarea id={id} value={form.note} placeholder="مثلاً همراه با کیف و دو باتری" onChange={(e) => setForm({ ...form, note: e.target.value })} />}
        </Field>
      </form>
    </Modal>
  );
}

function ReturnModal({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const [form, setForm] = useState({ returned_on: todayIso() as string | null, note: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: () => api.post(`tools/${tool.id}/return`, form),
    ...useSaved(`بازگشت «${tool.name}» ثبت شد.`, onClose, setErrors),
  });
  return (
    <Modal
      open
      title={`بازگشت ${tool.name}`}
      onClose={onClose}
      footer={<><Button loading={save.isPending} disabled={!form.returned_on} onClick={() => save.mutate()}>ثبت بازگشت</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      {tool.current && (
        <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">
          الان تحویل {tool.current.holder.full_name} در پروژه {tool.current.project.name} از {formatDay(tool.current.handed_on)}
        </p>
      )}
      <div className="space-y-4">
        <Field label="تاریخ بازگشت" error={errors.returned_on}>
          {(id) => <JalaliDateInput id={id} label="تاریخ بازگشت" value={form.returned_on} invalid={!!errors.returned_on} onChange={(v) => setForm({ ...form, returned_on: v })} />}
        </Field>
        <Field label="توضیح (اختیاری)" error={errors.note}>
          {(id) => <Textarea id={id} value={form.note} placeholder="مثلاً سالم برگشت" onChange={(e) => setForm({ ...form, note: e.target.value })} />}
        </Field>
      </div>
    </Modal>
  );
}

function HistoryModal({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const history = useQuery({ queryKey: ["tools", tool.id, "history"], queryFn: () => api.get<ToolHandover[]>(`tools/${tool.id}/history`) });
  return (
    <Modal open size="lg" title={`تاریخچه ${tool.name}`} onClose={onClose}>
      {history.isLoading && <Skeleton className="h-32" />}
      {history.error && <ErrorState message={errorMessage(history.error)} />}
      {history.data?.length === 0 && <EmptyState title="این ابزار هنوز به کسی تحویل نشده است" />}
      <HandoverList rows={history.data ?? []} showHolder />
    </Modal>
  );
}

function HandoverList({ rows, showHolder }: { rows: ToolHandover[]; showHolder?: boolean }) {
  return (
    <ol className="space-y-3">
      {rows.map((h) => (
        <li key={h.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">
              {showHolder ? h.holder.full_name : h.tool.name}
              <span className="font-normal text-slate-500"> · پروژه {h.project.name}</span>
            </p>
            {h.returned_on ? <Badge>بازگشته</Badge> : <Badge tone="brand">در دست</Badge>}
          </div>
          <p className="mt-1 text-slate-600 dark:text-slate-400">
            تحویل: {formatDay(h.handed_on)} توسط {h.handed_by.full_name}
            {h.note && <span className="text-slate-500"> — {h.note}</span>}
          </p>
          {h.returned_on && (
            <p className="text-slate-600 dark:text-slate-400">
              بازگشت: {formatDay(h.returned_on)}{h.returned_by && <> توسط {h.returned_by.full_name}</>}
              {h.return_note && <span className="text-slate-500"> — {h.return_note}</span>}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function MyToolsPage() {
  const current = useQuery({ queryKey: ["tools", "mine"], queryFn: () => api.get<ToolHandover[]>("tools/mine") });
  const past = useQuery({ queryKey: ["tools", "mine", "history"], queryFn: () => api.get<ToolHandover[]>("tools/mine", { scope: "history" }) });
  return (
    <div>
      <PageHeader title="ابزارهای من" description="ابزارهایی که تحویل شما است. برای بازگرداندن ابزار به مدیر مراجعه کنید." />
      {current.isLoading && <Skeleton className="h-32" />}
      {current.error && <ErrorState message={errorMessage(current.error)} onRetry={() => current.refetch()} />}
      {current.data?.length === 0 && <EmptyState title="ابزاری تحویل شما نیست" />}
      <HandoverList rows={current.data ?? []} />
      {!!past.data?.length && (
        <>
          <h2 className="mb-3 mt-8 font-semibold text-slate-600 dark:text-slate-400">ابزارهایی که برگردانده‌اید</h2>
          <HandoverList rows={past.data} />
        </>
      )}
    </div>
  );
}
