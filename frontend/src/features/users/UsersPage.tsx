import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useAuth } from "@/app/auth";
import {
  Badge, Button, Card, ConfirmModal, EmptyState, ErrorState, Input, PageHeader, Pagination, Skeleton,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage, type Paginated } from "@/lib/api";
import { formatDate, formatRelative } from "@/lib/date";
import { formatNumber } from "@/lib/digits";
import type { Project, UserRow } from "@/lib/types";

import { SetPasswordModal } from "./SetPasswordModal";
import { UserFormModal } from "./UserFormModal";

export function UsersPage() {
  const { me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<UserRow | "new" | null>(null);
  const [passwordFor, setPasswordFor] = useState<UserRow | null>(null);
  const [toggling, setToggling] = useState<UserRow | null>(null);

  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("projects") });
  const users = useQuery({
    queryKey: ["users", { search, project, status, page }],
    queryFn: () => api.get<Paginated<UserRow>>("users", { search, project, is_active: status, page }),
    placeholderData: keepPreviousData,
  });

  const toggle = useMutation({
    mutationFn: (u: UserRow) => api.post<UserRow>(`users/${u.id}/${u.is_active ? "deactivate" : "activate"}`),
    onSuccess: (u) => {
      toast.success(u.is_active ? "حساب کاربر فعال شد." : "حساب کاربر غیرفعال شد.");
      qc.invalidateQueries({ queryKey: ["users"] });
      setToggling(null);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div>
      <PageHeader
        title="کاربران"
        description={users.data ? `${formatNumber(users.data.count)} کاربر` : undefined}
        actions={<Button onClick={() => setEditing("new")}>کاربر جدید</Button>}
      />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <Input
            className="max-w-xs"
            placeholder="جستجوی نام یا نام کاربری…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
          <select
            aria-label="فیلتر پروژه"
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={project}
            onChange={(e) => { setProject(e.target.value); setPage(1); }}
          >
            <option value="">همه پروژه‌ها</option>
            {projects.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select
            aria-label="فیلتر وضعیت"
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          >
            <option value="">همه وضعیت‌ها</option>
            <option value="true">فعال</option>
            <option value="false">غیرفعال</option>
          </select>
        </div>

        {users.isLoading && <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
        {users.error && <ErrorState message={errorMessage(users.error)} onRetry={() => users.refetch()} />}
        {users.data && users.data.results.length === 0 && (
          <EmptyState title="کاربری پیدا نشد" description="فیلترها را تغییر دهید یا کاربر جدید بسازید." />
        )}
        {users.data && users.data.results.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-900/50">
                <tr>
                  <th className="px-4 py-3 font-medium">نام</th>
                  <th className="px-4 py-3 font-medium">نام کاربری</th>
                  <th className="px-4 py-3 font-medium">پروژه‌ها</th>
                  <th className="px-4 py-3 font-medium">وضعیت</th>
                  <th className="px-4 py-3 font-medium">آخرین ورود</th>
                  <th className="px-4 py-3 font-medium">تاریخ ایجاد</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.data.results.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">
                      {u.full_name}
                      {u.is_super_admin && <span className="ms-2"><Badge tone="brand">مدیر کل</Badge></span>}
                    </td>
                    <td className="px-4 py-3 ltr text-slate-600 dark:text-slate-400">{u.username}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {u.projects.length ? u.projects.map((d) => <Badge key={d.id}>{d.name}</Badge>) : <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">{u.is_active ? <Badge tone="green">فعال</Badge> : <Badge tone="red">غیرفعال</Badge>}</td>
                    <td className="px-4 py-3 text-slate-500">{u.last_login ? formatRelative(u.last_login) : "هرگز"}</td>
                    <td className="px-4 py-3 text-slate-500">{formatDate(u.created_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>ویرایش</Button>
                        <Button size="sm" variant="ghost" onClick={() => setPasswordFor(u)}>رمز عبور</Button>
                        {u.id !== me?.id && (
                          <Button size="sm" variant="ghost" onClick={() => setToggling(u)}>
                            {u.is_active ? "غیرفعال‌سازی" : "فعال‌سازی"}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {users.data && <Pagination page={users.data.page} totalPages={users.data.total_pages} onChange={setPage} />}
      </Card>

      {editing && (
        <UserFormModal
          user={editing === "new" ? null : editing}
          projects={projects.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      {passwordFor && <SetPasswordModal user={passwordFor} onClose={() => setPasswordFor(null)} />}
      <ConfirmModal
        open={toggling !== null}
        title={toggling?.is_active ? "غیرفعال‌سازی حساب" : "فعال‌سازی حساب"}
        message={
          toggling?.is_active
            ? `حساب «${toggling.full_name}» غیرفعال می‌شود و کاربر فوراً از سیستم خارج خواهد شد.`
            : `حساب «${toggling?.full_name ?? ""}» دوباره فعال می‌شود.`
        }
        confirmLabel={toggling?.is_active ? "غیرفعال کن" : "فعال کن"}
        danger={toggling?.is_active}
        loading={toggle.isPending}
        onConfirm={() => toggling && toggle.mutate(toggling)}
        onClose={() => setToggling(null)}
      />
    </div>
  );
}
