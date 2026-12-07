import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { Button, Checkbox, Field, Input, Modal } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage, type FieldErrors } from "@/lib/api";
import type { Project, UserRow } from "@/lib/types";

interface Props {
  user: UserRow | null;
  projects: Project[];
  onClose: () => void;
}

export function UserFormModal({ user, projects, onClose }: Props) {
  const isNew = user === null;
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    username: user?.username ?? "",
    first_name: user?.first_name ?? "",
    last_name: user?.last_name ?? "",
    password: "",
    project_ids: user?.projects.map((d) => d.id) ?? [],
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: () => {
      const { password, ...rest } = form;
      return isNew ? api.post<UserRow>("users", { ...rest, password }) : api.patch<UserRow>(`users/${user.id}`, rest);
    },
    onSuccess: () => {
      toast.success(isNew ? "کاربر جدید ساخته شد." : "تغییرات کاربر ذخیره شد.");
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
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
    if (!form.first_name.trim()) local.first_name = ["نام الزامی است."];
    if (!form.last_name.trim()) local.last_name = ["نام خانوادگی الزامی است."];
    if (!form.username.trim()) local.username = ["نام کاربری الزامی است."];
    if (isNew && form.password.length < 8) local.password = ["رمز عبور باید دست‌کم ۸ کاراکتر باشد."];
    setErrors(local);
    if (Object.keys(local).length === 0) save.mutate();
  }

  function toggleProject(id: number, on: boolean) {
    setForm((f) => ({
      ...f,
      project_ids: on ? [...f.project_ids, id] : f.project_ids.filter((d) => d !== id),
    }));
  }

  return (
    <Modal
      open
      title={isNew ? "کاربر جدید" : `ویرایش ${user.full_name}`}
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form="user-form" loading={save.isPending}>ذخیره</Button>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="نام" error={errors.first_name}>
            {(id) => <Input id={id} value={form.first_name} invalid={!!errors.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />}
          </Field>
          <Field label="نام خانوادگی" error={errors.last_name}>
            {(id) => <Input id={id} value={form.last_name} invalid={!!errors.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />}
          </Field>
        </div>
        <Field label="نام کاربری" error={errors.username} hint="حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط">
          {(id) => <Input id={id} dir="ltr" autoComplete="off" value={form.username} invalid={!!errors.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />}
        </Field>
        {isNew && (
          <Field label="رمز عبور" error={errors.password} hint="دست‌کم ۸ کاراکتر، نه فقط عدد">
            {(id) => <Input id={id} dir="ltr" type="password" autoComplete="new-password" value={form.password} invalid={!!errors.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}
          </Field>
        )}
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">پروژه‌ها</legend>
          <div className="grid grid-cols-2 gap-2">
            {projects.map((d) => (
              <Checkbox key={d.id} label={d.name} checked={form.project_ids.includes(d.id)} onChange={(on) => toggleProject(d.id, on)} />
            ))}
          </div>
          {errors.project_ids && <p className="mt-1 text-xs text-red-600">{errors.project_ids[0]}</p>}
        </fieldset>
      </form>
    </Modal>
  );
}
