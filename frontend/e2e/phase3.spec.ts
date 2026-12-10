import { expect, test, type Browser, type Page } from "@playwright/test";

import { ADMIN, ADMIN_PASSWORD, createProject, createUser, login, RUN } from "./helpers";

test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD تعریف نشده است.");

async function newSession(browser: Browser, user: string, pass: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, user, pass);
  return page;
}

test("گفتگو: مدیر اتاق می‌سازد، پیام لحظه‌ای می‌رسد، پیام خصوصی و اعلان صفحه اول", async ({ browser }) => {
  test.setTimeout(120_000);
  const username = `chat.${RUN}`;
  const password = "Chat-Pass-2026x";
  const last = `گفتگو ${RUN}`;
  const room = `اتاق هماهنگی ${RUN}`;
  const notice = `اعلان صفحه اول ${RUN}`;

  const admin = await newSession(browser, ADMIN, ADMIN_PASSWORD);
  const project = `پروژه گفتگو ${RUN}`;
  await createProject(admin, project);
  await createUser(admin, { username, password, first: "نگار", last, project });

  // اعلان: مدیر می‌سازد
  await admin.goto("/admin/announcements");
  await admin.getByRole("button", { name: "اعلان جدید" }).click();
  const form = admin.getByRole("dialog", { name: "اعلان جدید" });
  await form.getByLabel("عنوان").fill(notice);
  await form.getByLabel("متن", { exact: true }).fill("جلسه عمومی فردا ساعت ۹.");
  await form.getByRole("button", { name: "ذخیره" }).click();
  await expect(form).toBeHidden();

  // اتاق: مدیر می‌سازد و کاربر را اضافه می‌کند
  await admin.goto("/chat");
  await admin.getByRole("button", { name: "اتاق جدید" }).click();
  const dialog = admin.getByRole("dialog", { name: "اتاق جدید" });
  await dialog.getByLabel("نام اتاق").fill(room);
  await dialog.getByLabel("جستجوی کاربر").fill(last);
  await dialog.getByLabel(`نگار ${last}`).check();
  await dialog.getByRole("button", { name: "ذخیره" }).click();
  await expect(admin.getByRole("heading", { level: 2, name: room })).toBeVisible();
  await expect(admin.getByRole("paragraph").filter({ hasText: "۲ عضو" })).toBeVisible();

  // کاربر وارد می‌شود: اعلان بالای صفحه اول است
  const user = await newSession(browser, username, password);
  const board = user.getByRole("region", { name: "اعلانات" });
  await expect(board).toContainText(notice);

  // کاربر اتاق را باز می‌کند؛ پیام مدیر بدون بارگذاری مجدد صفحه می‌رسد
  await user.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: /پیام‌ها/ }).click();
  await user.getByRole("link", { name: new RegExp(room) }).click();
  await expect(user.getByText("هنوز پیامی نیست")).toBeVisible();

  await admin.getByLabel("متن پیام").fill("سلام، گزارش هفتگی را تا ظهر بفرستید.");
  await admin.getByLabel("متن پیام").press("Enter");
  await expect(user.locator("p", { hasText: "سلام، گزارش هفتگی را تا ظهر بفرستید." })).toBeVisible({ timeout: 10_000 });

  await user.getByLabel("متن پیام").fill("چشم، تا ظهر می‌فرستم.");
  await user.getByRole("button", { name: "ارسال" }).click();
  await expect(admin.locator("p", { hasText: "چشم، تا ظهر می‌فرستم." })).toBeVisible({ timeout: 10_000 });

  // پیام خصوصی مدیر به کاربر؛ کاربر نشانگر پیام خوانده‌نشده می‌بیند
  await admin.goto("/chat");
  await admin.getByRole("button", { name: "پیام خصوصی" }).click();
  const pick = admin.getByRole("dialog", { name: "پیام خصوصی" });
  await pick.getByLabel("جستجوی کاربر").fill(last);
  await pick.getByLabel(`نگار ${last}`).check();
  await pick.getByRole("button", { name: "شروع گفتگو" }).click();
  await expect(admin.getByRole("heading", { level: 2, name: `نگار ${last}` })).toBeVisible();
  await admin.getByLabel("متن پیام").fill("یک سؤال خصوصی دارم.");
  await admin.getByLabel("متن پیام").press("Enter");

  await user.goto("/");
  const chatLink = user.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: /پیام‌ها/ });
  await expect(chatLink).toContainText("۱", { timeout: 10_000 });
  await chatLink.click();
  await user.getByRole("link", { name: /مدیر/ }).first().click();
  await expect(user.locator("p", { hasText: "یک سؤال خصوصی دارم." })).toBeVisible();
  await expect(chatLink).not.toContainText("۱");

  // کاربر عادی نمی‌تواند اتاق بسازد و فقط می‌تواند به مدیر پیام دهد
  await user.goto("/chat");
  await expect(user.getByRole("button", { name: "اتاق جدید" })).toHaveCount(0);
  await expect(user.getByRole("button", { name: "پیام به مدیر" })).toBeVisible();
});
