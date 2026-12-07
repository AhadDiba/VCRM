import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatDay } from "@/lib/date";
import { formatNumber, toFaDigits } from "@/lib/digits";
import type { Person, Task, TaskMeta, TaskPriority, TaskStatus } from "@/lib/types";

export function useTaskMeta() {
  return useQuery({ queryKey: ["tasks", "meta"], queryFn: () => api.get<TaskMeta>("tasks/meta"), staleTime: Infinity });
}

const STATUS_TONE: Record<TaskStatus, "gray" | "brand" | "amber" | "green" | "red"> = {
  new: "gray",
  in_progress: "brand",
  done_by_user: "amber",
  approved: "green",
  returned: "red",
};

const PRIORITY_STYLE: Record<TaskPriority, string> = {
  low: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
  medium: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
  high: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  urgent: "bg-red-600 text-white dark:bg-red-500",
};

export function StatusBadge({ status, label }: { status: TaskStatus; label: string }) {
  return <Badge tone={STATUS_TONE[status]}>{label}</Badge>;
}

export function PriorityBadge({ priority, label }: { priority: TaskPriority; label: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium", PRIORITY_STYLE[priority])}>
      {label}
    </span>
  );
}

export function DueDate({ task }: { task: Pick<Task, "due_at" | "is_overdue"> }) {
  if (!task.due_at) return <span className="text-slate-400">بدون مهلت</span>;
  return (
    <span className={cn(task.is_overdue ? "font-medium text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-400")}>
      {task.is_overdue && "عقب‌افتاده · "}
      {formatDate(task.due_at)}
    </span>
  );
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div
      className={cn("h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800", className)}
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`پیشرفت ${toFaDigits(value)}٪`}
    >
      <div className="h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${value}%` }} />
    </div>
  );
}

export function Avatar({ person, size = "sm" }: { person: Person; size?: "sm" | "md" }) {
  return (
    <span
      title={person.full_name}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700 ring-2 ring-white dark:bg-brand-500/20 dark:text-brand-100 dark:ring-slate-900",
        size === "sm" ? "size-7 text-xs" : "size-9 text-sm",
      )}
    >
      {person.full_name.charAt(0)}
    </span>
  );
}

export function Assignees({ task }: { task: Pick<Task, "assignment_type" | "assignees" | "project"> }) {
  if (task.assignment_type === "project") {
    return <span className="text-xs text-slate-500">کل پروژه {task.project.name}</span>;
  }
  const shown = task.assignees.slice(0, 3);
  const rest = task.assignees.length - shown.length;
  return (
    <span className="flex items-center -space-x-2 space-x-reverse" aria-label={`مسئولان: ${task.assignees.map((a) => a.full_name).join("، ")}`}>
      {shown.map((p) => (
        <Avatar key={p.id} person={p} />
      ))}
      {rest > 0 && (
        <span className="inline-flex size-7 items-center justify-center rounded-full bg-slate-200 text-xs ring-2 ring-white dark:bg-slate-700 dark:ring-slate-900">
          +{toFaDigits(rest)}
        </span>
      )}
    </span>
  );
}

/** کارت تسک: کل کارت یک لینک است و با صفحه‌کلید قابل دسترسی است. */
export function TaskCard({ task }: { task: Task }) {
  return (
    <Link
      to={`/tasks/${task.id}`}
      className="group flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-500/50 hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between gap-2">
        <PriorityBadge priority={task.priority} label={task.priority_label} />
        <StatusBadge status={task.status} label={task.status_label} />
      </div>
      <div className="min-h-[3.5rem]">
        <h3 className="line-clamp-2 font-semibold leading-7 group-hover:text-brand-700 dark:group-hover:text-brand-100">{task.title}</h3>
        {task.description && <p className="mt-1 line-clamp-2 text-sm leading-6 text-slate-500">{task.description}</p>}
      </div>
      {task.last_report && (
        <p className="truncate rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-400">
          <span className="font-medium">{task.last_report.author_name}</span>
          {task.last_report.work_date && <span className="text-slate-400"> ({formatDay(task.last_report.work_date)})</span>}
          <span className="font-medium">:</span> {task.last_report.body}
        </p>
      )}
      <div className="mt-auto space-y-3">
        <div className="flex items-center gap-2">
          <ProgressBar value={task.progress} className="flex-1" />
          <span className="text-xs text-slate-500">{toFaDigits(task.progress)}٪</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <Assignees task={task} />
          <div className="flex items-center gap-3">
            {task.attachment_count > 0 && (
              <span className="text-slate-500" title="پیوست‌ها">📎 {formatNumber(task.attachment_count)}</span>
            )}
            <DueDate task={task} />
          </div>
        </div>
        <p className="text-xs text-slate-400">{task.project.name}</p>
      </div>
    </Link>
  );
}

/** ردیف فشرده برای فهرست‌های کوتاه داشبورد و صفحه پروژه. */
export function TaskRow({ task }: { task: Task }) {
  return (
    <Link
      to={`/tasks/${task.id}`}
      className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{task.title}</p>
        <p className="mt-0.5 text-xs text-slate-500">
          {task.project.name} · <DueDate task={task} />
        </p>
      </div>
      <StatusBadge status={task.status} label={task.status_label} />
    </Link>
  );
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toFaDigits((bytes / 1024).toFixed(0))} کیلوبایت`;
  return `${toFaDigits((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;
}

