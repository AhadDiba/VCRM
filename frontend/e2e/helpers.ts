import { expect, type Page } from "@playwright/test";

export const ADMIN = process.env.E2E_ADMIN_USERNAME ?? "admin";
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
export const RUN = Date.now().toString(36);

export async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("رمز عبور").fill(password);
  await page.getByRole("button", { name: "ورود" }).click();
  await expect(page.getByRole("navigation", { name: "منوی اصلی" })).toBeVisible();
}

export async function logout(page: Page) {
  await page.locator("header button[aria-expanded]").click();
  await page.getByRole("button", { name: "خروج" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** کاربر جدید از طریق رابط مدیریت کاربران (مدیر باید وارد شده باشد). */
export async function createUser(page: Page, opts: { username: string; password: string; first: string; last: string; project: string }) {
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "کاربر جدید" }).click();
  const dialog = page.getByRole("dialog", { name: "کاربر جدید" });
  await dialog.getByLabel("نام", { exact: true }).fill(opts.first);
  await dialog.getByLabel("نام خانوادگی").fill(opts.last);
  await dialog.getByLabel("نام کاربری").fill(opts.username);
  await dialog.getByLabel("رمز عبور").fill(opts.password);
  await dialog.getByLabel(opts.project).check();
  await dialog.getByRole("button", { name: "ذخیره" }).click();
  await expect(dialog).toBeHidden();
}

/** پروژه جدید از صفحه مدیریت پروژه‌ها؛ تاریخ شروع پیش‌فرض امروز است. */
export async function createProject(page: Page, name: string, location = "تهران، خیابان آزادی") {
  await page.goto("/admin/projects");
  await page.getByRole("button", { name: "پروژه جدید" }).click();
  const dialog = page.getByRole("dialog", { name: "پروژه جدید" });
  await dialog.getByLabel("نام پروژه").fill(name);
  await dialog.getByLabel("محل پروژه").fill(location);
  await expect(dialog.getByRole("group", { name: "تاریخ شروع پروژه" })).toBeVisible();
  await dialog.getByRole("button", { name: "ذخیره" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name })).toBeVisible();
}
