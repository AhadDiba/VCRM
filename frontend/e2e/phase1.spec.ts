import { expect, test } from "@playwright/test";

import { ADMIN, ADMIN_PASSWORD, createProject, createUser, login, logout, RUN } from "./helpers";

test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD تعریف نشده است.");

test("صفحه ورود راست‌به‌چپ است و رمز اشتباه پیام فارسی می‌دهد", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "fa");
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain("Vazirmatn");
  await page.getByLabel("نام کاربری").fill(ADMIN);
  await page.getByLabel("رمز عبور").fill("definitely-wrong");
  await page.getByRole("button", { name: "ورود" }).click();
  await expect(page.getByRole("alert")).toHaveText("نام کاربری یا رمز عبور اشتباه است.");
});

test("مدیر کاربر می‌سازد و کاربر جدید فقط پروژه خودش را می‌بیند", async ({ page }) => {
  const username = `e2e.${RUN}`;
  const password = "E2e-Strong-Pass-1";
  const mine = `برج آزمون ${RUN}`;
  const other = `مجتمع دیگر ${RUN}`;
  await login(page, ADMIN, ADMIN_PASSWORD);
  await createProject(page, mine, `تهران، ونک، پلاک ${RUN}`);
  await createProject(page, other);
  // مشخصات پروژه روی کارت دیده می‌شود
  await expect(page.getByText(`تهران، ونک، پلاک ${RUN}`)).toBeVisible();

  await createUser(page, { username, password, first: "سارا", last: "آزمون", project: mine });
  await expect(page.getByRole("cell", { name: username })).toBeVisible();

  // تاریخ ایجاد شمسی و با ارقام فارسی است (مثلاً ۱۴۰۵/۰۹/۱۰)
  const row = page.getByRole("row").filter({ hasText: username });
  await expect(row).toContainText(/[۱۲][۳۴][۰-۹]{2}\/[۰-۹]{2}\/[۰-۹]{2}/);

  await logout(page);
  await login(page, username, password);
  const nav = page.getByRole("navigation", { name: "منوی اصلی" });
  await expect(nav.getByRole("link", { name: mine })).toBeVisible();
  await expect(nav.getByRole("link", { name: other })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "کاربران" })).toHaveCount(0);

  // دسترسی مستقیم به صفحه مدیریت برای کاربر عادی ممنوع است
  await page.goto("/admin/users");
  await expect(page.getByRole("button", { name: "کاربر جدید" })).toHaveCount(0);
});

test("اعلان ساخته‌شده روی داشبورد نمایش داده می‌شود", async ({ page }) => {
  const title = `اعلان آزمایشی ${RUN}`;
  await login(page, ADMIN, ADMIN_PASSWORD);
  await page.goto("/admin/announcements");
  await page.getByRole("button", { name: /^(اعلان جدید)$/ }).click();
  const dialog = page.getByRole("dialog", { name: "اعلان جدید" });
  await dialog.getByLabel("عنوان").fill(title);
  await dialog.getByLabel("متن", { exact: true }).fill("متن اعلان برای تست End-to-End.");
  await dialog.getByRole("button", { name: "ذخیره" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(title)).toBeVisible();

  await page.goto("/");
  await expect(page.getByText(title)).toBeVisible();
});

test("تم تاریک اعمال و پس از بارگذاری مجدد حفظ می‌شود", async ({ page }) => {
  await login(page, ADMIN, ADMIN_PASSWORD);
  const menu = page.locator("header button[aria-expanded]");
  await menu.click();
  await page.getByRole("button", { name: "تاریک" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  await menu.click();
  await page.getByRole("button", { name: "روشن" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});
