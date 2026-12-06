import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { formatDayLong, todayIso } from "../src/lib/date";

import { ADMIN, ADMIN_PASSWORD, createProject, createUser, login, logout, RUN } from "./helpers";

test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD تعریف نشده است.");

const here = path.dirname(fileURLToPath(import.meta.url));

test("چرخه کامل تسک: ایجاد، شروع، گزارش با پیوست، اعلام انجام و تأیید", async ({ page }) => {
  test.setTimeout(90_000);
  const username = `worker.${RUN}`;
  const password = "Worker-Pass-2026";
  const title = `بررسی فاکتورهای آذر ${RUN}`;
  const last = `کارگر ${RUN}`;

  // مدیر: کاربر و تسک
  const project = `پروژه تسک ${RUN}`;
  await login(page, ADMIN, ADMIN_PASSWORD);
  await createProject(page, project);
  await createUser(page, { username, password, first: "کاوه", last, project });
  await page.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: "تسک‌ها" }).click();
  await page.getByRole("button", { name: "تسک جدید" }).click();
  const form = page.getByRole("dialog", { name: "تسک جدید" });
  await form.getByLabel("عنوان", { exact: true }).fill(title);
  await form.getByLabel("توضیحات").fill("همه فاکتورهای ماه با صورت‌حساب بانک تطبیق داده شود.");
  await form.getByLabel("پروژه", { exact: true }).selectOption({ label: project });
  await form.getByLabel("اولویت").selectOption({ label: "فوری" });
  await form.getByLabel("افراد مشخص").check();
  await form.getByLabel(`کاوه ${last}`).check();
  await form.getByRole("button", { name: "ذخیره" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText("جدید", { exact: true })).toBeVisible();
  const taskUrl = page.url();
  await logout(page);

  // مسئول: شروع، گزارش با پیوست، اعلام انجام
  await login(page, username, password);
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible(); // در «کارهای من» داشبورد
  await page.goto(taskUrl);
  await expect(page.getByRole("button", { name: "ویرایش" })).toHaveCount(0);
  await page.getByRole("button", { name: "شروع کار" }).click();
  await expect(page.getByText("در حال انجام", { exact: true }).first()).toBeVisible();

  await page.getByLabel("گزارش جدید").fill("۴۰ فاکتور از ۶۰ فاکتور تطبیق داده شد.");
  await page.locator("#report-files").setInputFiles(path.join(here, "fixtures", "receipt.pdf"));
  await expect(page.getByText("receipt.pdf")).toBeVisible();
  await page.getByRole("button", { name: "ثبت گزارش" }).click();
  await expect(page.getByText("۴۰ فاکتور از ۶۰ فاکتور تطبیق داده شد.")).toBeVisible();
  // هر گزارش نام گزارش‌دهنده و تاریخ کار را دارد
  const report = page.getByRole("listitem").filter({ hasText: "۴۰ فاکتور از ۶۰" });
  await expect(report).toContainText(`کاوه ${last}`);
  await expect(report).toContainText(`گزارش کار ${formatDayLong(todayIso())}`);
  const download = page.getByRole("link", { name: /receipt\.pdf/ }).first();
  await expect(download).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toBe("receipt.pdf");

  await page.getByRole("button", { name: "✓ تمام شد" }).click();
  const done = page.getByRole("dialog", { name: "اعلام پایان کار به مدیر" });
  await done.getByLabel("توضیح برای مدیر (اختیاری)").fill("همه ۶۰ فاکتور تطبیق داده شد.");
  await done.getByRole("button", { name: "✓ تمام شد" }).click();
  await expect(done).toBeHidden();
  await expect(page.getByText("انجام‌شده توسط کاربر", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "تأیید" })).toHaveCount(0);
  await logout(page);

  // مدیر: نشانگر «منتظر تأیید» در منو و تأیید از داشبورد
  await login(page, ADMIN, ADMIN_PASSWORD);
  await expect(page.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: /تسک‌ها/ })).toContainText(/[۱-۹]/);
  await page.getByRole("link", { name: new RegExp(title) }).first().click();
  await page.getByRole("button", { name: "تأیید" }).click();
  await expect(page.getByText("تأییدشده", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "ویرایش" })).toHaveCount(0);
  await expect(page.getByText("وضعیت را از «انجام‌شده توسط کاربر» به «تأییدشده» تغییر داد")).toBeVisible();

  // نمای جدول و فیلتر
  await page.goto(`/tasks?search=${encodeURIComponent(RUN)}`);
  await page.getByRole("button", { name: "جدول" }).click();
  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toContainText("تأییدشده");
  await expect(row.getByLabel(`مسئولان: کاوه ${last}`)).toBeVisible();
});
