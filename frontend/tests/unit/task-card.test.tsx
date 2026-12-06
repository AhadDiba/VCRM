import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { TaskCard } from "@/features/tasks/shared";
import type { Task } from "@/lib/types";

const base: Task = {
  id: 7,
  title: "شمارش موجودی انبار",
  description: "",
  project: { id: 2, name: "برج آفتاب" },
  assignment_type: "users",
  assignees: [
    { id: 1, full_name: "مریم حسینی" },
    { id: 2, full_name: "نیما صادقی" },
    { id: 3, full_name: "حامد نوری" },
    { id: 4, full_name: "سارا احمدی" },
    { id: 5, full_name: "علی رضایی" },
  ],
  priority: "urgent",
  priority_label: "فوری",
  status: "in_progress",
  status_label: "در حال انجام",
  due_at: "2026-11-25T08:00:00Z",
  is_overdue: true,
  progress: 45,
  created_by: { id: 9, full_name: "مدیر سیستم" },
  approved_by: null,
  approved_at: null,
  report_count: 1,
  attachment_count: 2,
  last_report: { body: "قفسه A شمارش شد", author_name: "مریم حسینی", work_date: "2026-11-29", created_at: "2026-11-30T08:00:00Z" },
  created_at: "2026-11-20T08:00:00Z",
  updated_at: "2026-11-30T08:00:00Z",
};

function renderCard(task: Task) {
  return render(<MemoryRouter><TaskCard task={task} /></MemoryRouter>);
}

describe("TaskCard", () => {
  it("کل کارت لینک به جزئیات است و وضعیت، اولویت و آخرین گزارش را نشان می‌دهد", () => {
    renderCard(base);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tasks/7");
    expect(screen.getByText("فوری")).toBeInTheDocument();
    expect(screen.getByText("در حال انجام")).toBeInTheDocument();
    expect(screen.getByText(/قفسه A شمارش شد/)).toBeInTheDocument();
  });

  it("مهلت گذشته را با برچسب عقب‌افتاده و تاریخ شمسی نشان می‌دهد", () => {
    renderCard(base);
    expect(screen.getByText(/عقب‌افتاده · ۱۴۰۵\/۰۹\/۰۴/)).toBeInTheDocument();
  });

  it("حداکثر سه آواتار و شمارنده بقیه مسئولان با ارقام فارسی", () => {
    renderCard(base);
    expect(screen.getByText("+۲")).toBeInTheDocument();
    expect(screen.getByLabelText(/مسئولان: مریم حسینی، نیما صادقی/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "45");
  });

  it("تسک پروژه‌ای به‌جای آواتار نام پروژه را نشان می‌دهد", () => {
    renderCard({ ...base, assignment_type: "project", assignees: [], is_overdue: false, due_at: null });
    expect(screen.getByText("کل پروژه برج آفتاب")).toBeInTheDocument();
    expect(screen.getByText("بدون مهلت")).toBeInTheDocument();
  });
});
