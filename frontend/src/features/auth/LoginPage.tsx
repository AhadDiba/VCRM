import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import logoFull from "@/assets/logo-full.png";

import { FullPageSpinner, useAuth } from "@/app/auth";
import { Button, Card, Field, Input } from "@/components/ui";
import { errorMessage } from "@/lib/api";

export function LoginPage() {
  const { me, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) return <FullPageSpinner />;
  if (me) return <Navigate to="/" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError("نام کاربری و رمز عبور را وارد کنید.");
      return;
    }
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      const from = (location.state as { from?: string } | null)?.from ?? "/";
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setPassword("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-linear-to-b from-brand-100 via-slate-50 to-slate-50 p-4 dark:from-brand-900/40 dark:via-slate-950 dark:to-slate-950">
      <Card className="w-full max-w-sm p-8">
        <div className="mb-8 text-center">
          <img
            src={logoFull}
            alt="فارانوآوران افراز پرداز"
            width={360}
            height={408}
            className="mx-auto mb-5 h-auto w-40 rounded-xl bg-white p-2"
          />
          <h1 className="text-xl font-bold">ورود به سامانه</h1>
          <p className="mt-1 text-sm text-slate-500">برای ادامه نام کاربری و رمز عبور خود را وارد کنید.</p>
        </div>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label="نام کاربری">
            {(id) => (
              <Input id={id} dir="ltr" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
            )}
          </Field>
          <Field label="رمز عبور">
            {(id) => (
              <Input id={id} dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            )}
          </Field>
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={submitting}>
            ورود
          </Button>
        </form>
      </Card>
    </div>
  );
}
