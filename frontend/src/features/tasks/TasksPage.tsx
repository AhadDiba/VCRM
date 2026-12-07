import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useAuth } from "@/app/auth";
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, Skeleton } from "@/components/ui";
import { api, errorMessage, type Paginated } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatNumber, toFaDigits } from "@/lib/digits";
import type { Project, Task } from "@/lib/types";

import { TaskFormModal } from "./TaskFormModal";
import { Assignees, DueDate, PriorityBadge, ProgressBar, StatusBadge, TaskCard, useTaskMeta } from "./shared";

type View = "cards" | "table";

const FILTER_KEYS = ["search", "project", "status", "priority", "assignee", "overdue", "open", "ordering"] as const;

function readView(): View {
  try {
    return localStorage.getItem("crm-task-view") === "table" ? "table" : "cards";
  } catch {
    return "cards";
  }
}

export function TasksPage() {
  const { can } = useAuth();
  const meta = useTaskMeta();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>(readView);
  const [creating, setCreating] = useState(false);
  const page = Number(params.get("page") ?? "1") || 1;

  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""])) as Record<(typeof FILTER_KEYS)[number], string>;
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("projects") });
  const tasks = useQuery({
    queryKey: ["tasks", "list", filters, page],
    queryFn: () => api.get<Paginated<Task>>("tasks", { ...filters, page, page_size: 24 }),
    placeholderData: keepPreviousData,
  });

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next, { replace: true });
  }

  function setPage(p: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    setParams(next);
  }

  function changeView(v: View) {
    setView(v);
    try {
      localStorage.setItem("crm-task-view", v);
    } catch {
      /* ذخیره نمای انتخابی اختیاری است */
    }
  }

  const activeFilterCount = FILTER_KEYS.filter((k) => k !== "ordering" && filters[k]).length;

  return (
    <div>
      <PageHeader
        title="تسک‌ها"
        description={tasks.data ? `${formatNumber(tasks.data.count)} تسک` : undefined}
        actions={
          <>
            <div className="flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700" role="group" aria-label="نوع نمایش">
              {(["cards", "table"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => changeView(v)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm",
                    view === v ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 dark:text-slate-400",
                  )}
                >
                  {v === "cards" ? "کارت" : "جدول"}
                </button>
              ))}
            </div>
            {can("task.create") && <Button onClick={() => setCreating(true)}>تسک جدید</Button>}
          </>
        }
      />

      <div className="flex flex-col gap-6 lg:flex-row">
        <aside className="lg:w-60 lg:shrink-0" aria-label="فیلترها">
          <Card className="space-y-4 p-4 lg:sticky lg:top-0">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">فیلترها</h2>
              {activeFilterCount > 0 && (
                <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setParams({}, { replace: true })}>
                  پاک کردن ({toFaDigits(activeFilterCount)})
                </button>
              )}
            </div>
            <Input placeholder="جستجوی عنوان…" aria-label="جستجوی عنوان" value={filters.search} onChange={(e) => setFilter("search", e.target.value)} />
            <FilterSelect label="پروژه" value={filters.project} onChange={(v) => setFilter("project", v)}
              options={projects.data?.map((d) => ({ value: String(d.id), label: d.name })) ?? []} />
            <FilterSelect label="وضعیت" value={filters.status} onChange={(v) => setFilter("status", v)} options={meta.data?.statuses ?? []} />
            <FilterSelect label="اولویت" value={filters.priority} onChange={(v) => setFilter("priority", v)} options={meta.data?.priorities ?? []} />
            <FilterSelect
              label="مرتب‌سازی"
              value={filters.ordering}
              onChange={(v) => setFilter("ordering", v)}
              placeholder="جدیدترین"
              options={[
                { value: "due_at", label: "نزدیک‌ترین مهلت" },
                { value: "-priority", label: "بیشترین اولویت" },
                { value: "-updated_at", label: "آخرین تغییر" },
                { value: "created_at", label: "قدیمی‌ترین" },
              ]}
            />
            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Toggle label="فقط کارهای من" checked={filters.assignee === "me"} onChange={(on) => setFilter("assignee", on ? "me" : "")} />
              <Toggle label="فقط باز (تأییدنشده)" checked={filters.open === "true"} onChange={(on) => setFilter("open", on ? "true" : "")} />
              <Toggle label="فقط عقب‌افتاده" checked={filters.overdue === "true"} onChange={(on) => setFilter("overdue", on ? "true" : "")} />
            </div>
          </Card>
        </aside>

        <section className="min-w-0 flex-1">
          {tasks.isLoading && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-52" />)}
            </div>
          )}
          {tasks.error && <ErrorState message={errorMessage(tasks.error)} onRetry={() => tasks.refetch()} />}
          {tasks.data && tasks.data.results.length === 0 && (
            <Card>
              <EmptyState
                title={activeFilterCount ? "تسکی با این فیلترها پیدا نشد" : "هنوز تسکی وجود ندارد"}
                description={activeFilterCount ? "فیلترها را تغییر دهید." : undefined}
                action={can("task.create") && !activeFilterCount ? <Button onClick={() => setCreating(true)}>ایجاد اولین تسک</Button> : undefined}
              />
            </Card>
          )}
          {tasks.data && tasks.data.results.length > 0 && (
            <div className={cn(tasks.isFetching && "opacity-70 transition-opacity")}>
              {view === "cards" ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {tasks.data.results.map((t) => <TaskCard key={t.id} task={t} />)}
                </div>
              ) : (
                <TaskTable tasks={tasks.data.results} />
              )}
              {tasks.data.total_pages > 1 && (
                <Card className="mt-4">
                  <Pagination page={tasks.data.page} totalPages={tasks.data.total_pages} onChange={setPage} />
                </Card>
              )}
            </div>
          )}
        </section>
      </div>

      {creating && (
        <TaskFormModal task={null} defaultProjectId={filters.project ? Number(filters.project) : undefined} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}

function TaskTable({ tasks }: { tasks: Task[] }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-900/50">
          <tr>
            <th className="px-4 py-3 font-medium">عنوان</th>
            <th className="px-4 py-3 font-medium">پروژه</th>
            <th className="px-4 py-3 font-medium">مسئول</th>
            <th className="px-4 py-3 font-medium">اولویت</th>
            <th className="px-4 py-3 font-medium">وضعیت</th>
            <th className="px-4 py-3 font-medium">مهلت</th>
            <th className="px-4 py-3 font-medium">پیشرفت</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {tasks.map((t) => (
            <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <td className="max-w-xs px-4 py-3">
                <Link to={`/tasks/${t.id}`} className="line-clamp-1 font-medium hover:text-brand-600">{t.title}</Link>
              </td>
              <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{t.project.name}</td>
              <td className="px-4 py-3"><Assignees task={t} /></td>
              <td className="px-4 py-3"><PriorityBadge priority={t.priority} label={t.priority_label} /></td>
              <td className="px-4 py-3"><StatusBadge status={t.status} label={t.status_label} /></td>
              <td className="whitespace-nowrap px-4 py-3"><DueDate task={t} /></td>
              <td className="px-4 py-3">
                <div className="flex w-28 items-center gap-2">
                  <ProgressBar value={t.progress} className="flex-1" />
                  <span className="text-xs text-slate-500">{toFaDigits(t.progress)}٪</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function FilterSelect({
  label, value, onChange, options, placeholder = "همه",
}: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <Select className="w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
