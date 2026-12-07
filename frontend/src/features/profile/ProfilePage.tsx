import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { useAuth } from "@/app/auth";
import { Badge, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage, type FieldErrors } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

export function ProfilePage() {
  const { me } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ current_password: "", new_password: "", confirm: "" });
  const [errors, setErrors] = useState<FieldErrors>({});

  const change = useMutation({
    mutationFn: () => api.post("auth/change-password", { current_password: form.current_password, new_password: form.new_password }),
    onSuccess: () => {
      toast.success("رمز عبور شما تغییر کرد.");
      setForm({ current_password: "", new_password: "", confirm: "" });
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors({ ...err.fields, new_password: err.fields.password ?? err.fields.new_password });
      toast.error(errorMessage(err));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const local: FieldErrors = {};
    if (!form.current_password) local.current_password = ["رمز فعلی را وارد کنید."];
    if (form.new_password.length < 8) local.new_password = ["رمز عبور باید دست‌کم ۸ کاراکتر باشد."];
    if (form.new_password !== form.confirm) local.confirm = ["تکرار رمز عبور یکسان نیست."];
    setErrors(local);
    if (!Object.keys(local).length) change.mutate();
  }

  if (!me) return null;
  return (
    <div className="max-w-2xl">
      <PageHeader title="پروفایل" />
      <Card className="mb-6 p-5">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">نام</dt><dd className="mt-1 font-medium">{me.full_name}</dd></div>
          <div><dt className="text-slate-500">نام کاربری</dt><dd className="ltr mt-1 font-medium">{me.username}</dd></div>
          <div><dt className="text-slate-500">پروژه‌ها</dt><dd className="mt-1 flex flex-wrap gap-1">{me.projects.length ? me.projects.map((d) => <Badge key={d.id}>{d.name}</Badge>) : "—"}</dd></div>
          <div><dt className="text-slate-500">آخرین ورود</dt><dd className="mt-1">{formatDateTime(me.last_login)}</dd></div>
        </dl>
      </Card>
      <Card className="p-5">
        <h2 className="mb-4 font-semibold">تغییر رمز عبور</h2>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="رمز عبور فعلی" error={errors.current_password}>
            {(id) => <Input id={id} dir="ltr" type="password" autoComplete="current-password" value={form.current_password} onChange={(e) => setForm({ ...form, current_password: e.target.value })} />}
          </Field>
          <Field label="رمز عبور جدید" error={errors.new_password}>
            {(id) => <Input id={id} dir="ltr" type="password" autoComplete="new-password" value={form.new_password} onChange={(e) => setForm({ ...form, new_password: e.target.value })} />}
          </Field>
          <Field label="تکرار رمز عبور جدید" error={errors.confirm}>
            {(id) => <Input id={id} dir="ltr" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />}
          </Field>
          <Button type="submit" loading={change.isPending}>تغییر رمز</Button>
        </form>
      </Card>
    </div>
  );
}
