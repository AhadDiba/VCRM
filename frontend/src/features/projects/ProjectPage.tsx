import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";

import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { api, errorMessage, type Paginated } from "@/lib/api";
import { useAuth } from "@/app/auth";
import { formatDay, formatRelative } from "@/lib/date";
import { formatNumber } from "@/lib/digits";
import { TaskCard } from "@/features/tasks/shared";
import { DeliveryStatusBadge, formatQuantity } from "@/features/deliveries/shared";
import type { ActivityEntry, Delivery, Project, Member, Task, ToolHandover } from "@/lib/types";

import { ProjectMeta } from "./ProjectsAdminPage";

/** صفحه پروژه: تسک‌های باز، ابزارها، کالاها، اعضا و فعالیت اخیر. */
export function ProjectPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const project = useQuery({ queryKey: ["project", id], queryFn: () => api.get<Project>(`projects/${id}`) });
  const members = useQuery({ queryKey: ["project", id, "members"], queryFn: () => api.get<Member[]>(`projects/${id}/members`), enabled: project.isSuccess });
  const tasks = useQuery({
    queryKey: ["tasks", "project", id],
    queryFn: () => api.get<Paginated<Task>>("tasks", { project: id, open: "true", ordering: "due_at", page_size: 6 }),
    enabled: project.isSuccess,
  });
  const tools = useQuery({ queryKey: ["tools", "project", id], queryFn: () => api.get<ToolHandover[]>(`projects/${id}/tools`), enabled: project.isSuccess });
  const deliveries = useQuery({
    queryKey: ["deliveries", "project", id],
    queryFn: () => api.get<Paginated<Delivery>>("deliveries", { project: id!, page_size: 10 }),
    enabled: project.isSuccess && can("delivery.manage"),
  });
  const activity = useQuery({ queryKey: ["project", id, "activity"], queryFn: () => api.get<ActivityEntry[]>(`projects/${id}/activity`), enabled: project.isSuccess });

  if (project.isLoading) return <Skeleton className="h-40" />;
  if (project.error) return <ErrorState message={errorMessage(project.error)} />;
  if (!project.data) return null;

  return (
    <div>
      <PageHeader title={project.data.name} description={project.data.description || `${formatNumber(project.data.member_count)} عضو فعال`} />
      <Card className="mb-6 px-5 py-3">
        <ProjectMeta project={project.data} />
      </Card>
      <Card className="mb-6 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">تسک‌های باز {tasks.data ? `(${formatNumber(tasks.data.count)})` : ""}</h2>
          <Link to={`/tasks?project=${id}`} className="text-sm text-brand-600 hover:underline">همه تسک‌های پروژه</Link>
        </div>
        {tasks.isLoading && <Skeleton className="h-40" />}
        {tasks.data?.results.length === 0 && <EmptyState title="تسک بازی در این پروژه نیست" />}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tasks.data?.results.map((t) => <TaskCard key={t.id} task={t} />)}
        </div>
      </Card>
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">ابزارهای این پروژه {tools.data ? `(${formatNumber(tools.data.length)})` : ""}</h2>
            {can("tool.manage") && <Link to={`/tools?project=${id}`} className="text-sm text-brand-600 hover:underline">مدیریت ابزارها</Link>}
          </div>
          {tools.isLoading && <Skeleton className="h-24" />}
          {tools.data?.length === 0 && <EmptyState title="ابزاری در این پروژه نیست" />}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {tools.data?.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{h.tool.name}{h.tool.serial && <>{" "}<bdi dir="ltr" className="text-xs font-normal text-slate-400">{h.tool.serial}</bdi></>}</p>
                  <p className="text-xs text-slate-500">تحویل {h.holder.full_name} از {formatDay(h.handed_on)}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        {can("delivery.manage") && (
          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">کالاهای تحویلی این پروژه {deliveries.data ? `(${formatNumber(deliveries.data.count)})` : ""}</h2>
              <Link to={`/deliveries?project=${id}`} className="text-sm text-brand-600 hover:underline">همه</Link>
            </div>
            {deliveries.isLoading && <Skeleton className="h-24" />}
            {deliveries.data?.results.length === 0 && <EmptyState title="کالایی برای این پروژه ثبت نشده است" />}
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {deliveries.data?.results.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium"><bdi>{d.item_name}</bdi> <span className="text-slate-500">— {formatQuantity(d)}</span></p>
                    <p className="text-xs text-slate-500">به {d.recipient.full_name}، {formatDay(d.delivered_on)}</p>
                  </div>
                  <DeliveryStatusBadge status={d.status} label={d.status_label} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 font-semibold">اعضا</h2>
          {members.isLoading && <Skeleton className="h-24" />}
          {members.data?.length === 0 && <EmptyState title="هنوز عضوی ندارد" />}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {members.data?.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <span className="flex size-8 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold dark:bg-slate-800">
                  {m.full_name.charAt(0)}
                </span>
                <div>
                  <p className="text-sm font-medium">{m.full_name}</p>
                  <p className="ltr text-xs text-slate-500">{m.username}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <h2 className="mb-4 font-semibold">فعالیت‌های اخیر</h2>
          {activity.isLoading && <Skeleton className="h-24" />}
          {activity.data?.length === 0 && <EmptyState title="فعالیتی ثبت نشده است" />}
          <ul className="space-y-3">
            {activity.data?.map((a) => (
              <li key={a.id} className="text-sm">
                <span className="font-medium">{a.actor_name || "سیستم"}</span>{" "}
                <span className="text-slate-600 dark:text-slate-400">{a.action_label}</span>
                <p className="text-xs text-slate-400">{formatRelative(a.created_at)}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
