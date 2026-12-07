import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "@/app/auth";
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { AnnouncementCard } from "@/features/announcements/AnnouncementCard";
import { api, errorMessage } from "@/lib/api";
import { formatRelative } from "@/lib/date";
import { formatNumber } from "@/lib/digits";
import { usePendingDeliveries } from "@/features/deliveries/shared";
import { TaskRow } from "@/features/tasks/shared";
import type { Announcement, Dashboard, TaskSummary } from "@/lib/types";

export function DashboardPage() {
  const { me } = useAuth();
  const pending = usePendingDeliveries().data?.count ?? 0;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.get<Dashboard>("reports/dashboard"),
  });

  return (
    <div>
      <PageHeader title={`سلام، ${me?.first_name ?? ""}`} description="خلاصه وضعیت امروز" />
      {pending > 0 && (
        <Link
          to="/deliveries?status=pending"
          className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <span>{formatNumber(pending)} کالا به شما تحویل شده که منتظر تأیید دریافت است.</span>
          <span className="font-medium">بررسی و تأیید ←</span>
        </Link>
      )}
      {isLoading && <DashboardSkeleton />}
      {error && <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />}
      {data && (
        <div className="space-y-6">
          <AnnouncementsBoard items={data.announcements} />
          {data.stats && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
              <Stat label="کاربران فعال" value={data.stats.users_active} sub={`از ${formatNumber(data.stats.users_total)} کاربر`} />
              <Stat label="پروژه‌ها" value={data.stats.projects_total} />
              <Stat label="اعلان‌های فعال" value={data.stats.announcements_active} />
            </div>
          )}
          {data.tasks && <TaskSection tasks={data.tasks} />}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="contents">
              <Card className="p-5">
                <h2 className="mb-4 font-semibold">{data.role === "admin" ? "پروژه‌ها" : "پروژه‌های من"}</h2>
                {data.projects.length === 0 ? (
                  <p className="text-sm text-slate-500">عضو هیچ پروژه‌ای نیستید.</p>
                ) : (
                  <ul className="space-y-1">
                    {data.projects.map((d) => (
                      <li key={d.id}>
                        <Link
                          to={`/projects/${d.id}`}
                          className="flex items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <span>{d.name}</span>
                          <span className="text-xs text-slate-500">{formatNumber(d.member_count)} عضو</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              {data.recent_activity && (
                <Card className="p-5">
                  <h2 className="mb-4 font-semibold">فعالیت‌های اخیر</h2>
                  <ul className="space-y-3">
                    {data.recent_activity.map((a) => (
                      <li key={a.id} className="text-sm">
                        <span className="font-medium">{a.actor_name || "سیستم"}</span>{" "}
                        <span className="text-slate-600 dark:text-slate-400">{a.action_label}</span>
                        <p className="text-xs text-slate-400">{formatRelative(a.created_at)}</p>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** اعلانات بالای صفحه اول، برای همه کاربران. سنجاق‌شده‌ها پررنگ‌تر و اول نمایش داده می‌شوند. */
function AnnouncementsBoard({ items }: { items: Announcement[] }) {
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;
  const visible = showAll ? items : items.slice(0, 4);
  return (
    <section aria-labelledby="announcements-title" className="rounded-2xl border border-brand-200 bg-brand-50/70 p-4 sm:p-5 dark:border-brand-500/30 dark:bg-brand-500/5">
      <h2 id="announcements-title" className="mb-3 flex items-center gap-2 font-bold text-brand-800 dark:text-brand-200">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M4 10v4h3l6 4V6L7 10H4zM17 9a4 4 0 0 1 0 6" />
        </svg>
        اعلانات
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        {visible.map((a) => (
          <div key={a.id} className={a.is_pinned ? "md:col-span-2" : undefined}>
            <AnnouncementCard item={a} />
          </div>
        ))}
      </div>
      {items.length > 4 && (
        <button type="button" className="mt-3 text-sm font-medium text-brand-700 hover:underline dark:text-brand-200" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "نمایش کمتر" : `نمایش همه اعلانات (${formatNumber(items.length)})`}
        </button>
      )}
    </section>
  );
}

function TaskSection({ tasks }: { tasks: TaskSummary }) {
  const open = tasks.by_status.new + tasks.by_status.in_progress + tasks.by_status.returned;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="تسک‌های باز" value={open} to="/tasks?open=true" />
        <Stat label="منتظر تأیید" value={tasks.by_status.done_by_user} to="/tasks?status=done_by_user" />
        <Stat label="عقب‌افتاده" value={tasks.overdue} to="/tasks?overdue=true" danger={tasks.overdue > 0} />
        <Stat label="تأییدشده" value={tasks.by_status.approved} to="/tasks?status=approved" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">کارهای من</h2>
            <Link to="/tasks?assignee=me&open=true" className="text-sm text-brand-600 hover:underline">
              همه ({formatNumber(tasks.mine_count)})
            </Link>
          </div>
          {tasks.mine.length === 0 ? (
            <EmptyState title="کار بازی برای شما وجود ندارد" />
          ) : (
            <div className="-mx-3">{tasks.mine.map((t) => <TaskRow key={t.id} task={t} />)}</div>
          )}
        </Card>
        {tasks.awaiting_approval && (
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">منتظر تأیید شما</h2>
              <Link to="/tasks?status=done_by_user" className="text-sm text-brand-600 hover:underline">همه</Link>
            </div>
            {tasks.awaiting_approval.length === 0 ? (
              <EmptyState title="تسکی منتظر تأیید نیست" />
            ) : (
              <div className="-mx-3">{tasks.awaiting_approval.map((t) => <TaskRow key={t.id} task={t} />)}</div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, sub, to, danger }: { label: string; value: number; sub?: string; to?: string; danger?: boolean }) {
  const content = (
    <Card className="h-full p-4 transition-colors hover:border-brand-500/50">
      <p className="text-sm text-slate-500">{label}</p>
      <p className={danger ? "mt-2 text-2xl font-bold text-red-600 dark:text-red-400" : "mt-2 text-2xl font-bold"}>{formatNumber(value)}</p>
      {sub && <p className="mt-1 text-xs text-slate-400">{sub}</p>}
    </Card>
  );
  return to ? <Link to={to}>{content}</Link> : content;
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}
