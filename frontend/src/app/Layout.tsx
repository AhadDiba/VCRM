import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import logoMark from "@/assets/logo-mark.png";
import { Modal } from "@/components/ui";
import { useChatUnread } from "@/features/chat/ChatPage";
import { usePendingDeliveries } from "@/features/deliveries/shared";
import { api } from "@/lib/api";

import { cn } from "@/lib/cn";
import { toFaDigits } from "@/lib/digits";
import type { Me, Theme } from "@/lib/types";

import { ME_KEY, useAuth } from "./auth";
import { useOnline, usePwaInstall } from "./pwa";
import { saveTheme } from "./theme";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  perm?: string;
  badge?: number;
}

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const MAIN_NAV: NavItem[] = [
  { to: "/", label: "داشبورد", icon: icon("M3 12l9-8 9 8M5 10v10h14V10") },
  { to: "/tasks", label: "تسک‌ها", icon: icon("M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11"), perm: "task.view" },
];

const ADMIN_NAV: NavItem[] = [
  { to: "/admin/users", label: "کاربران", icon: icon("M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6"), perm: "user.manage" },
  { to: "/admin/projects", label: "پروژه‌ها", icon: icon("M4 20V8l8-4 8 4v12M9 20v-6h6v6"), perm: "project.manage" },
  { to: "/admin/announcements", label: "اعلانات عمومی", icon: icon("M4 10v4h3l6 4V6L7 10H4zM17 9a4 4 0 0 1 0 6"), perm: "announcement.manage" },
  { to: "/admin/audit", label: "گزارش رویدادها", icon: icon("M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"), perm: "audit.view" },
];

export function Layout() {
  const { me, can } = useAuth();
  const location = useLocation();
  const fullBleed = location.pathname.startsWith("/chat");
  const online = useOnline();
  const isManager = can("task.approve");
  const chatEnabled = can("chat.with_users") || can("chat.with_admin");
  const unread = useChatUnread(!!me && chatEnabled).data?.unread ?? 0;
  const awaiting = useQuery({
    queryKey: ["tasks", "awaiting-count"],
    queryFn: () => api.get<{ count: number }>("tasks/awaiting-count"),
    enabled: !!me && isManager,
    refetchInterval: 60_000,
  }).data?.count ?? 0;
  const pendingDeliveries = usePendingDeliveries(!!me).data?.count ?? 0;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("crm-sidebar") === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  if (!me) return null;

  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem("crm-sidebar", c ? "0" : "1");
      return !c;
    });
  };

  const projectNav: NavItem[] = me.projects.map((d) => ({
    to: `/projects/${d.id}`,
    label: d.name,
    icon: icon("M4 6h16M4 12h16M4 18h10"),
  }));

  const sidebar = (
    <nav className="flex h-full flex-col gap-6 overflow-y-auto p-3" aria-label="منوی اصلی">
      <div className="flex h-10 items-center gap-2 px-2">
        <img src={logoMark} alt="" className="size-8 shrink-0 rounded-md bg-white p-0.5 ring-1 ring-slate-200 dark:ring-slate-700" />
        {!collapsed && <span className="truncate font-bold">فارانوآوران</span>}
      </div>
      <NavGroup
        items={[
          ...MAIN_NAV.filter((i) => !i.perm || can(i.perm)).map((i) => (i.to === "/tasks" ? { ...i, badge: awaiting } : i)),
          ...(chatEnabled ? [{ to: "/chat", label: "پیام‌ها", icon: icon("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"), badge: unread }] : []),
          { to: "/tools", label: can("tool.manage") ? "ابزار" : "ابزارهای من", icon: icon("M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z") },
          { to: "/deliveries", label: "کالاهای تحویلی", icon: icon("M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8"), badge: pendingDeliveries },
          { to: "/finance", label: "مالی", icon: icon("M3 7h18v12H3zM3 11h18M7 15h4M16 3l-4 4-4-4") },
        ]}
        collapsed={collapsed} onNavigate={() => setMobileOpen(false)} />
      {projectNav.length > 0 && (
        <NavGroup title="پروژه‌های من" items={projectNav} collapsed={collapsed} onNavigate={() => setMobileOpen(false)} />
      )}
      {ADMIN_NAV.some((i) => !i.perm || can(i.perm)) && (
        <NavGroup
          title="مدیریت"
          items={ADMIN_NAV.filter((i) => !i.perm || can(i.perm))}
          collapsed={collapsed}
          onNavigate={() => setMobileOpen(false)}
        />
      )}
      <button
        type="button"
        onClick={toggle}
        className="mt-auto hidden items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 lg:flex dark:hover:bg-slate-800"
        aria-label={collapsed ? "باز کردن منو" : "جمع کردن منو"}
      >
        {icon(collapsed ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6")}
        {!collapsed && "جمع کردن منو"}
      </button>
    </nav>
  );

  return (
    <div className="flex h-dvh">
      <aside
        className={cn(
          "hidden shrink-0 border-l border-slate-200 bg-white transition-[width] duration-200 lg:block dark:border-slate-800 dark:bg-slate-900",
          collapsed ? "w-16" : "w-64",
        )}
      >
        {sidebar}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="animate-fade-in absolute inset-y-0 right-0 w-64 bg-white dark:bg-slate-900">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar me={me} onMenu={() => setMobileOpen(true)} />
        {!online && (
          <div role="status" className="shrink-0 bg-amber-500 px-4 py-1.5 text-center text-sm font-medium text-white">
            اتصال اینترنت قطع است؛ تغییرات تا وصل شدن دوباره ذخیره نمی‌شوند.
          </div>
        )}
        {fullBleed ? (
          <main className="min-h-0 flex-1 overflow-hidden">
            <Outlet />
          </main>
        ) : (
          <main className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-6xl p-4 sm:p-6">
              <Outlet />
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

function NavGroup({ title, items, collapsed, onNavigate }: { title?: string; items: NavItem[]; collapsed: boolean; onNavigate: () => void }) {
  return (
    <div className="space-y-1">
      {title && !collapsed && <p className="px-3 text-xs font-medium text-slate-400">{title}</p>}
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/"}
          onClick={onNavigate}
          title={collapsed ? item.label : undefined}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
              isActive
                ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-100"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800",
            )
          }
        >
          <span className="relative">
            {item.icon}
            {collapsed && !!item.badge && <span className="absolute -top-1 -end-1 size-2.5 rounded-full bg-red-500" aria-hidden />}
          </span>
          {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
          {!collapsed && !!item.badge && (
            <span className="min-w-5 rounded-full bg-red-500 px-1.5 text-center text-xs font-medium leading-5 text-white" aria-label={`${toFaDigits(item.badge)} مورد جدید`}>
              {toFaDigits(item.badge)}
            </span>
          )}
        </NavLink>
      ))}
    </div>
  );
}

const THEME_LABELS: Record<Theme, string> = { light: "روشن", dark: "تاریک", system: "مطابق سیستم" };

function Topbar({ me, onMenu }: { me: Me; onMenu: () => void }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [iosHelp, setIosHelp] = useState(false);
  const pwa = usePwaInstall();

  async function changeTheme(theme: Theme) {
    qc.setQueryData<Me | null>(ME_KEY, (prev) => (prev ? { ...prev, theme } : prev));
    await saveTheme(theme).catch(() => undefined);
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
      <button type="button" className="rounded-md p-1.5 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800" onClick={onMenu} aria-label="منو">
        {icon("M4 6h16M4 12h16M4 18h16")}
      </button>
      <div className="flex-1" />
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-expanded={open}
        >
          <span className="flex size-8 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700">
            {me.first_name.charAt(0)}
          </span>
          <span className="hidden sm:inline">{me.full_name}</span>
        </button>
        {open && (
          <div
            className="animate-fade-in absolute left-0 top-12 z-30 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-800 dark:bg-slate-900"
            onMouseLeave={() => setOpen(false)}
          >
            <p className="px-2 pb-2 text-xs text-slate-500 ltr">{me.username}</p>
            <button type="button" className="w-full rounded-md px-2 py-2 text-right text-sm hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setOpen(false); navigate("/profile"); }}>
              پروفایل و رمز عبور
            </button>
            {(pwa.canInstall || pwa.iosHint) && (
              <button
                type="button"
                className="w-full rounded-md px-2 py-2 text-right text-sm font-medium text-brand-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => {
                  setOpen(false);
                  if (pwa.canInstall) void pwa.install();
                  else setIosHelp(true);
                }}
              >
                نصب برنامه روی دستگاه
              </button>
            )}
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <p className="px-2 py-1 text-xs text-slate-400">تم</p>
            {(Object.keys(THEME_LABELS) as Theme[]).map((t) => (
              <button
                key={t}
                type="button"
                className={cn("w-full rounded-md px-2 py-1.5 text-right text-sm hover:bg-slate-100 dark:hover:bg-slate-800", me.theme === t && "font-semibold text-brand-600")}
                onClick={() => changeTheme(t)}
              >
                {THEME_LABELS[t]}
              </button>
            ))}
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button
              type="button"
              className="w-full rounded-md px-2 py-2 text-right text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
              onClick={async () => {
                await logout();
                navigate("/login", { replace: true });
              }}
            >
              خروج
            </button>
          </div>
        )}
      </div>
      <Modal open={iosHelp} title="نصب روی آیفون یا آیپد" onClose={() => setIosHelp(false)}>
        <ol className="list-decimal space-y-2 ps-5 text-sm leading-7">
          <li>این صفحه را در Safari باز کنید.</li>
          <li>دکمه اشتراک‌گذاری (مربع با فلش رو به بالا) را بزنید.</li>
          <li>گزینه «Add to Home Screen» را انتخاب کنید و «Add» را بزنید.</li>
        </ol>
      </Modal>
    </header>
  );
}
