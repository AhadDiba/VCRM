import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { Button, Card, ConfirmModal, EmptyState, ErrorState, Field, Modal, Skeleton, Textarea } from "@/components/ui";
import { JalaliDateInput } from "@/components/ui/JalaliDateInput";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage } from "@/lib/api";
import { formatDateTime, formatDayLong, formatRelative, todayIso } from "@/lib/date";
import { toFaDigits } from "@/lib/digits";
import type { TaskAttachment, TaskDetail, TaskHistoryEntry, TaskReport, TaskStatus } from "@/lib/types";

import { TaskFormModal } from "./TaskFormModal";
import { Avatar, DueDate, fileSize, PriorityBadge, ProgressBar, StatusBadge, useTaskMeta } from "./shared";

interface ActionDef {
  label: string;
  variant: "primary" | "secondary" | "danger";
  /** نیاز به پنجره: گزارش (اختیاری) یا توضیح الزامی */
  needs?: "report" | "note";
  dialogTitle?: string;
  order: number;
}

function actionFor(from: TaskStatus, to: TaskStatus): ActionDef {
  if (to === "done_by_user") return { label: "✓ تمام شد", variant: "primary", needs: "report", dialogTitle: "اعلام پایان کار به مدیر", order: 0 };
  if (to === "in_progress") return { label: from === "new" ? "شروع کار" : "ادامه کار", variant: "secondary", order: 1 };
  if (to === "approved") return { label: "تأیید", variant: "primary", order: 0 };
  if (from === "approved") return { label: "بازگشایی", variant: "secondary", needs: "note", dialogTitle: "بازگشایی تسک تأییدشده", order: 2 };
  return { label: "برگشت برای اصلاح", variant: "danger", needs: "note", dialogTitle: "برگشت برای اصلاح", order: 1 };
}

export function TaskDetailPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [dialog, setDialog] = useState<{ to: TaskStatus; action: ActionDef } | null>(null);

  const task = useQuery({ queryKey: ["task", id], queryFn: () => api.get<TaskDetail>(`tasks/${id}`) });
  const reports = useQuery({ queryKey: ["task", id, "reports"], queryFn: () => api.get<TaskReport[]>(`tasks/${id}/reports`), enabled: task.isSuccess });
  const history = useQuery({ queryKey: ["task", id, "history"], queryFn: () => api.get<TaskHistoryEntry[]>(`tasks/${id}/history`), enabled: task.isSuccess });
  const attachments = useQuery({ queryKey: ["task", id, "attachments"], queryFn: () => api.get<TaskAttachment[]>(`tasks/${id}/attachments`), enabled: task.isSuccess });

  function refreshAll(updated?: TaskDetail) {
    if (updated) qc.setQueryData(["task", id], updated);
    qc.invalidateQueries({ queryKey: ["task", id] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  const transition = useMutation({
    mutationFn: (v: { status: TaskStatus; note?: string; report?: string }) => api.post<TaskDetail>(`tasks/${id}/status`, v),
    onSuccess: (t) => {
      toast.success(t.status === "done_by_user" ? "پایان کار به مدیر اعلام شد." : `وضعیت تسک به «${t.status_label}» تغییر کرد.`);
      qc.invalidateQueries({ queryKey: ["tasks", "awaiting-count"] });
      setDialog(null);
      refreshAll(t);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const archive = useMutation({
    mutationFn: () => api.delete(`tasks/${id}`),
    onSuccess: () => {
      toast.success("تسک بایگانی شد.");
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      navigate("/tasks", { replace: true });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (task.isLoading) return <Skeleton className="h-96" />;
  if (task.error) {
    return (
      <Card>
        <ErrorState message={errorMessage(task.error)} onRetry={task.error instanceof ApiError && task.error.status === 404 ? undefined : () => task.refetch()} />
        <div className="pb-6 text-center"><Link to="/tasks" className="text-sm text-brand-600 hover:underline">بازگشت به فهرست تسک‌ها</Link></div>
      </Card>
    );
  }
  const t = task.data;
  if (!t) return null;
  const p = t.permissions;

  return (
    <div>
      <nav className="mb-3 text-sm text-slate-500" aria-label="مسیر">
        <Link to="/tasks" className="hover:text-brand-600">تسک‌ها</Link>
        <span className="mx-2">/</span>
        <span>{t.project.name}</span>
      </nav>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={t.status} label={t.status_label} />
            <PriorityBadge priority={t.priority} label={t.priority_label} />
            {t.is_overdue && <span className="text-xs font-medium text-red-600 dark:text-red-400">عقب‌افتاده</span>}
          </div>
          <h1 className="text-xl font-bold leading-9">{t.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[...p.transitions].sort((a, b) => actionFor(t.status, a).order - actionFor(t.status, b).order).map((to) => {
            const action = actionFor(t.status, to);
            return (
              <Button
                key={to}
                variant={action.variant}
                loading={transition.isPending && transition.variables?.status === to && !action.needs}
                onClick={() => (action.needs ? setDialog({ to, action }) : transition.mutate({ status: to }))}
              >
                {action.label}
              </Button>
            );
          })}
          {p.can_edit && <Button variant="secondary" onClick={() => setEditing(true)}>ویرایش</Button>}
          {p.can_archive && <Button variant="ghost" className="text-red-600" onClick={() => setArchiving(true)}>بایگانی</Button>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">توضیحات</h2>
            {t.description ? (
              <p className="whitespace-pre-line text-sm leading-7 text-slate-700 dark:text-slate-300">{t.description}</p>
            ) : (
              <p className="text-sm text-slate-400">توضیحی ثبت نشده است.</p>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 font-semibold">گزارش‌های کار</h2>
            {reports.isLoading && <Skeleton className="h-24" />}
            {reports.data?.length === 0 && <EmptyState title="هنوز گزارشی ثبت نشده است" />}
            <ol className="space-y-4">
              {reports.data?.map((r) => (
                <li key={r.id} className="flex gap-3">
                  <Avatar person={r.author} size="md" />
                  <div className="min-w-0 flex-1 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm">
                        <span className="font-medium">{r.author.full_name}</span>
                        <span className="text-slate-500"> · گزارش کار </span>
                        <time className="font-medium" dateTime={r.work_date}>{formatDayLong(r.work_date)}</time>
                      </span>
                      <time className="text-xs text-slate-400" dateTime={r.created_at} title={`ثبت: ${formatDateTime(r.created_at)}`}>ثبت {formatRelative(r.created_at)}</time>
                    </div>
                    <p className="whitespace-pre-line text-sm leading-7">{r.body}</p>
                    {r.attachments.length > 0 && <AttachmentList items={r.attachments} compact />}
                  </div>
                </li>
              ))}
            </ol>
            {p.can_report && <ReportForm taskId={id} onDone={() => refreshAll()} />}
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 font-semibold">تاریخچه وضعیت</h2>
            {history.isLoading && <Skeleton className="h-20" />}
            <ol className="relative space-y-4 border-r border-slate-200 pr-5 dark:border-slate-800">
              {history.data?.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -right-[1.65rem] top-1.5 size-2.5 rounded-full bg-brand-600 ring-4 ring-white dark:ring-slate-900" />
                  <p className="text-sm">
                    <span className="font-medium">{h.changed_by.full_name}</span>{" "}
                    {h.from_status ? (
                      <>وضعیت را از «{h.from_label}» به «{h.to_label}» تغییر داد</>
                    ) : (
                      <>تسک را ایجاد کرد</>
                    )}
                  </p>
                  {h.note && <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{h.note}</p>}
                  <time className="text-xs text-slate-400" dateTime={h.created_at}>{formatDateTime(h.created_at)}</time>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <dl className="space-y-4 text-sm">
              <Detail label="پروژه"><Link to={`/projects/${t.project.id}`} className="hover:text-brand-600">{t.project.name}</Link></Detail>
              <Detail label="مسئول">
                {t.assignment_type === "project" ? (
                  <span>کل پروژه</span>
                ) : (
                  <ul className="space-y-2">
                    {t.assignees.map((a) => (
                      <li key={a.id} className="flex items-center gap-2"><Avatar person={a} />{a.full_name}</li>
                    ))}
                  </ul>
                )}
              </Detail>
              <Detail label="مهلت"><DueDate task={t} />{t.due_at && <span className="block text-xs text-slate-400">{formatDateTime(t.due_at)}</span>}</Detail>
              <Detail label="ایجادکننده">{t.created_by.full_name} · <span className="text-slate-500">{formatRelative(t.created_at)}</span></Detail>
              {t.approved_by && t.approved_at && (
                <Detail label="تأییدکننده">{t.approved_by.full_name} · <span className="text-slate-500">{formatDateTime(t.approved_at)}</span></Detail>
              )}
            </dl>
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold">پیشرفت</h2>
            <ProgressEditor task={t} onSaved={(u) => refreshAll(u)} />
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold">پیوست‌ها</h2>
            {attachments.isLoading && <Skeleton className="h-12" />}
            {attachments.data?.length === 0 && <p className="text-sm text-slate-400">پیوستی وجود ندارد.</p>}
            {attachments.data && attachments.data.length > 0 && <AttachmentList items={attachments.data} />}
            {p.can_attach && <AttachmentUploader taskId={id} onDone={() => refreshAll()} />}
          </Card>
        </div>
      </div>

      {dialog && (
        <TransitionDialog
          action={dialog.action}
          pending={transition.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(text) =>
            transition.mutate(dialog.action.needs === "report" ? { status: dialog.to, ...(text ? { report: text } : {}) } : { status: dialog.to, note: text })
          }
        />
      )}
      {editing && <TaskFormModal task={t} onClose={() => setEditing(false)} />}
      <ConfirmModal
        open={archiving}
        title="بایگانی تسک"
        message="تسک از فهرست‌ها خارج می‌شود ولی گزارش‌ها، پیوست‌ها و تاریخچه آن حفظ می‌شوند. ادامه می‌دهید؟"
        confirmLabel="بایگانی"
        danger
        loading={archive.isPending}
        onConfirm={() => archive.mutate()}
        onClose={() => setArchiving(false)}
      />
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="mb-1 text-xs text-slate-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function TransitionDialog({
  action, pending, onClose, onSubmit,
}: { action: ActionDef; pending: boolean; onClose: () => void; onSubmit: (text: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isReport = action.needs === "report";

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!isReport && !text.trim()) {
      setError("توضیح الزامی است.");
      return;
    }
    onSubmit(text.trim());
  }

  return (
    <Modal
      open
      title={action.dialogTitle ?? action.label}
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form="transition-form" variant={action.variant === "danger" ? "danger" : "primary"} loading={pending}>{action.label}</Button>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
        </>
      }
    >
      <form id="transition-form" onSubmit={submit} noValidate>
        <Field
          label={isReport ? "توضیح برای مدیر (اختیاری)" : "توضیح"}
          error={error ?? undefined}
          hint={isReport ? "مدیر باخبر می‌شود و کار را تأیید یا برای اصلاح برمی‌گرداند. توضیح در گزارش‌های تسک ثبت می‌شود." : "این توضیح برای مسئولان تسک نمایش داده می‌شود."}
        >
          {(fid) => <Textarea id={fid} rows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
      </form>
    </Modal>
  );
}

function ProgressEditor({ task, onSaved }: { task: TaskDetail; onSaved: (t: TaskDetail) => void }) {
  const toast = useToast();
  const [value, setValue] = useState(task.progress);
  useEffect(() => setValue(task.progress), [task.progress]);
  const save = useMutation({
    mutationFn: (progress: number) => api.post<TaskDetail>(`tasks/${task.id}/progress`, { progress }),
    onSuccess: (t) => {
      toast.success("پیشرفت ثبت شد.");
      onSaved(t);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setValue(task.progress);
    },
  });

  if (!task.permissions.can_update_progress) {
    return (
      <div className="flex items-center gap-3">
        <ProgressBar value={task.progress} className="flex-1" />
        <span className="text-sm text-slate-500">{toFaDigits(task.progress)}٪</span>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value}
          aria-label="درصد پیشرفت"
          className="flex-1 accent-brand-600"
          onChange={(e) => setValue(Number(e.target.value))}
        />
        <span className="w-10 text-left text-sm font-medium">{toFaDigits(value)}٪</span>
      </div>
      {value !== task.progress && (
        <Button size="sm" loading={save.isPending} onClick={() => save.mutate(value)}>ثبت پیشرفت</Button>
      )}
    </div>
  );
}

function AttachmentList({ items, compact }: { items: TaskAttachment[]; compact?: boolean }) {
  return (
    <ul className={compact ? "mt-2 flex flex-wrap gap-2" : "space-y-2"}>
      {items.map((a) => (
        <li key={a.id}>
          <a
            href={a.download_url}
            className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm hover:border-brand-500 hover:text-brand-700 dark:border-slate-700 dark:hover:text-brand-100"
            download
          >
            <span aria-hidden>📎</span>
            <span className="min-w-0 flex-1 truncate" dir="auto">{a.original_name}</span>
            <span className="shrink-0 text-xs text-slate-400">{fileSize(a.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** بارگذاری تک‌تک فایل‌ها تا محدودیت حجم هر درخواست (۲۵ مگابایت در Nginx) رعایت شود. */
async function uploadFiles(taskId: string, files: File[], reportId?: number): Promise<string[]> {
  const failed: string[] = [];
  for (const file of files) {
    const body = new FormData();
    body.append("files", file);
    if (reportId) body.append("report_id", String(reportId));
    try {
      await api.post(`tasks/${taskId}/attachments`, body);
    } catch (err) {
      failed.push(`${file.name}: ${errorMessage(err)}`);
    }
  }
  return failed;
}

function FilePicker({ files, onChange, inputId }: { files: File[]; onChange: (f: File[]) => void; inputId: string }) {
  const meta = useTaskMeta();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <input
        ref={ref}
        id={inputId}
        type="file"
        multiple
        className="sr-only"
        accept={meta.data?.allowed_extensions.join(",")}
        onChange={(e) => {
          onChange([...files, ...Array.from(e.target.files ?? [])]);
          if (ref.current) ref.current.value = "";
        }}
      />
      <label htmlFor={inputId} className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-brand-600 hover:underline">
        📎 افزودن فایل
      </label>
      {meta.data && <span className="ms-2 text-xs text-slate-400">حداکثر {toFaDigits(meta.data.max_upload_mb)} مگابایت برای هر فایل</span>}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">
              <span dir="auto">{f.name}</span>
              <button type="button" aria-label={`حذف ${f.name}`} className="text-slate-500 hover:text-red-600" onClick={() => onChange(files.filter((_, j) => j !== i))}>✕</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportForm({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [workDate, setWorkDate] = useState<string | null>(todayIso());
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string[] | undefined>();
  const submit = useMutation({
    mutationFn: async () => {
      const report = await api.post<TaskReport>(`tasks/${taskId}/reports`, { body, work_date: workDate });
      return uploadFiles(taskId, files, report.id);
    },
    onSuccess: (failed) => {
      setBody("");
      setFiles([]);
      setWorkDate(todayIso());
      if (failed.length) toast.error(`گزارش ثبت شد ولی این فایل‌ها بارگذاری نشدند: ${failed.join(" | ")}`);
      else toast.success("گزارش ثبت شد.");
      onDone();
    },
    onError: (err) => {
      if (err instanceof ApiError) setDateError(err.fields.work_date);
      toast.error(errorMessage(err));
    },
  });

  return (
    <form
      className="mt-5 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body.trim()) return setError("متن گزارش الزامی است.");
        if (!workDate) return setDateError(["تاریخ کار را مشخص کنید."]);
        setError(null);
        setDateError(undefined);
        submit.mutate();
      }}
      noValidate
    >
      <Field label="تاریخ انجام کار" error={dateError}>
        {(id) => <JalaliDateInput id={id} label="تاریخ انجام کار" value={workDate} invalid={!!dateError} onChange={setWorkDate} />}
      </Field>
      <Field label="گزارش جدید" error={error ?? undefined} hint="گزارش‌ها پس از ثبت قابل ویرایش یا حذف نیستند.">
        {(id) => <Textarea id={id} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />}
      </Field>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <FilePicker files={files} onChange={setFiles} inputId="report-files" />
        <Button type="submit" loading={submit.isPending}>ثبت گزارش</Button>
      </div>
    </form>
  );
}

function AttachmentUploader({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const upload = useMutation({
    mutationFn: () => uploadFiles(taskId, files),
    onSuccess: (failed) => {
      setFiles([]);
      if (failed.length) toast.error(failed.join(" | "));
      else toast.success("فایل‌ها بارگذاری شدند.");
      onDone();
    },
  });
  return (
    <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
      <FilePicker files={files} onChange={setFiles} inputId="task-files" />
      {files.length > 0 && <Button size="sm" loading={upload.isPending} onClick={() => upload.mutate()}>بارگذاری</Button>}
    </div>
  );
}
