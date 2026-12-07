import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import {
  Badge, Button, Card, Checkbox, ErrorState, Field, Input, Modal, PageHeader, Skeleton, Textarea,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage, type FieldErrors, type Paginated } from "@/lib/api";
import { JalaliDateInput } from "@/components/ui/JalaliDateInput";
import { formatDayLong, todayIso } from "@/lib/date";
import { formatNumber } from "@/lib/digits";
import type { Project, Member, UserRow } from "@/lib/types";

export function ProjectsAdminPage() {
  const [editing, setEditing] = useState<Project | "new" | null>(null);
  const [membersOf, setMembersOf] = useState<Project | null>(null);
  const list = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("projects") });

  return (
    <div>
      <PageHeader title="پروژه‌ها" actions={<Button onClick={() => setEditing("new")}>پروژه جدید</Button>} />
      {list.isLoading && <Skeleton className="h-40" />}
      {list.error && <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data?.map((d) => (
          <Card key={d.id} className="flex flex-col p-5">
            <div className="flex items-start justify-between">
              <Link to={`/projects/${d.id}`} className="font-semibold hover:text-brand-600">{d.name}</Link>
              {!d.is_active && <Badge tone="red">غیرفعال</Badge>}
            </div>
            <ProjectMeta project={d} />
            <p className="mt-3 flex-1 text-sm text-slate-600 dark:text-slate-400">{d.description || "بدون توضیحات"}</p>
            <p className="mt-3 text-sm text-slate-500">{formatNumber(d.member_count)} عضو فعال</p>
            <div className="mt-4 flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing(d)}>ویرایش</Button>
              <Button size="sm" variant="secondary" onClick={() => setMembersOf(d)}>مدیریت اعضا</Button>
            </div>
          </Card>
        ))}
      </div>
      {editing && <ProjectForm project={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {membersOf && <MembersModal project={membersOf} onClose={() => setMembersOf(null)} />}
    </div>
  );
}

function ProjectForm({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<{ name: string; location: string; start_date: string | null; description: string; is_active: boolean }>({
    name: project?.name ?? "",
    location: project?.location ?? "",
    start_date: project?.start_date ?? todayIso(),
    description: project?.description ?? "",
    is_active: project?.is_active ?? true,
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: () => {
      const body = form;
      return project ? api.patch(`projects/${project.id}`, body) : api.post("projects", body);
    },
    onSuccess: () => {
      toast.success("پروژه ذخیره شد.");
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["auth", "me"] });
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
    if (!form.name.trim()) local.name = ["نام پروژه الزامی است."];
    if (!form.location.trim()) local.location = ["محل پروژه الزامی است."];
    if (!form.start_date) local.start_date = ["تاریخ شروع الزامی است."];
    setErrors(local);
    if (!Object.keys(local).length) save.mutate();
  }

  return (
    <Modal
      open
      title={project ? `ویرایش ${project.name}` : "پروژه جدید"}
      onClose={onClose}
      footer={<><Button type="submit" form="project-form" loading={save.isPending}>ذخیره</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <form id="project-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="نام پروژه" error={errors.name}>
          {(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="محل پروژه" error={errors.location} hint="شهر و آدرس محل اجرای پروژه">
          {(id) => <Input id={id} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />}
        </Field>
        <Field label="تاریخ شروع پروژه" error={errors.start_date}>
          {(id) => <JalaliDateInput id={id} label="تاریخ شروع پروژه" value={form.start_date} invalid={!!errors.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />}
        </Field>
        <Field label="توضیحات (اختیاری)" error={errors.description}>
          {(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
        </Field>
        {project && <Checkbox label="پروژه فعال است" checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} />}
      </form>
    </Modal>
  );
}

function MembersModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<number[] | null>(null);
  const [filter, setFilter] = useState("");

  const users = useQuery({
    queryKey: ["users", "all-active"],
    queryFn: () => api.get<Paginated<UserRow>>("users", { is_active: "true", page_size: 100 }),
  });
  const members = useQuery({
    queryKey: ["project", String(project.id), "members"],
    queryFn: () => api.get<Member[]>(`projects/${project.id}/members`),
  });
  const current = selected ?? members.data?.map((m) => m.id) ?? [];

  const save = useMutation({
    mutationFn: () => api.put(`projects/${project.id}/members`, { user_ids: current }),
    onSuccess: () => {
      toast.success("اعضای پروژه به‌روز شد.");
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["project"] });
      qc.invalidateQueries({ queryKey: ["users"] });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const visible = users.data?.results.filter((u) => u.full_name.includes(filter) || u.username.includes(filter)) ?? [];

  return (
    <Modal
      open
      size="lg"
      title={`اعضای ${project.name}`}
      onClose={onClose}
      footer={<><Button loading={save.isPending} disabled={!members.data} onClick={() => save.mutate()}>ذخیره اعضا</Button><Button variant="ghost" onClick={onClose}>انصراف</Button></>}
    >
      <Input placeholder="جستجوی کاربر…" value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-4" />
      {(users.isLoading || members.isLoading) && <Skeleton className="h-32" />}
      {users.data && users.data.count > users.data.results.length && (
        <p className="mb-3 text-xs text-amber-600">فقط ۱۰۰ کاربر اول نمایش داده می‌شود؛ برای بقیه از صفحه کاربران استفاده کنید.</p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {members.data && visible.map((u) => (
          <Checkbox
            key={u.id}
            label={`${u.full_name} (${u.username})`}
            checked={current.includes(u.id)}
            onChange={(on) => setSelected(on ? [...current, u.id] : current.filter((x) => x !== u.id))}
          />
        ))}
      </div>
    </Modal>
  );
}

export function ProjectMeta({ project }: { project: Pick<Project, "location" | "start_date"> }) {
  return (
    <dl className="mt-2 space-y-1 text-sm text-slate-500">
      <div className="flex gap-1.5"><dt className="shrink-0">محل:</dt><dd className="text-slate-700 dark:text-slate-300">{project.location}</dd></div>
      <div className="flex gap-1.5"><dt className="shrink-0">شروع:</dt><dd className="text-slate-700 dark:text-slate-300">{formatDayLong(project.start_date)}</dd></div>
    </dl>
  );
}
