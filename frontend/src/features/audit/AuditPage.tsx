import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Card, EmptyState, ErrorState, PageHeader, Pagination, Skeleton } from "@/components/ui";
import { api, errorMessage, type Paginated } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import type { AuditEntry } from "@/lib/types";

const ACTIONS: Record<string, string> = {
  "": "همه رویدادها",
  "auth.login": "ورود به سیستم",
  "auth.login_failed": "تلاش ناموفق برای ورود",
  "auth.logout": "خروج از سیستم",
  "auth.password_changed": "تغییر رمز عبور",
  "user.created": "ایجاد کاربر",
  "user.updated": "ویرایش کاربر",
  "user.password_set": "تعیین رمز عبور کاربر",
  "user.deactivated": "غیرفعال‌سازی کاربر",
  "project.created": "ایجاد پروژه",
  "announcement.created": "ایجاد اعلان عمومی",
};

export function AuditPage() {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["audit", action, page],
    queryFn: () => api.get<Paginated<AuditEntry>>("audit-logs", { action, page }),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader title="گزارش رویدادها" description="ثبت دائمی فعالیت‌های مهم سیستم" />
      <Card>
        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <select
            aria-label="نوع رویداد"
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
          >
            {Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {list.isLoading && <div className="p-4"><Skeleton className="h-40" /></div>}
        {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
        {list.data?.results.length === 0 && <EmptyState title="رویدادی پیدا نشد" />}
        {list.data && list.data.results.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-900/50">
                <tr>
                  <th className="px-4 py-3 font-medium">زمان</th>
                  <th className="px-4 py-3 font-medium">انجام‌دهنده</th>
                  <th className="px-4 py-3 font-medium">رویداد</th>
                  <th className="px-4 py-3 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {list.data.results.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(e.created_at)}</td>
                    <td className="px-4 py-3">{e.actor_name || <span className="ltr">{e.actor_username || "—"}</span>}</td>
                    <td className="px-4 py-3">{e.action_label}</td>
                    <td className="ltr px-4 py-3 text-slate-500">{e.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.total_pages} onChange={setPage} />}
      </Card>
    </div>
  );
}
