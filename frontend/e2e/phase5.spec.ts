import { expect, test, type Browser, type Page } from "@playwright/test";

import { ADMIN, ADMIN_PASSWORD, createProject, createUser, login, RUN } from "./helpers";

test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD تعریف نشده است.");

async function newSession(browser: Browser, user: string, pass: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, user, pass);
  return page;
}

// یک PNG واقعی ۲×۲
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGNkYPj/n4GBgYGJgYGBAQAh/wQB2N1H1wAAAABJRU5ErkJggg==",
  "base64",
);

test("فایل در گفتگو و بخش مالی: مدیر پرداخت ثبت می‌کند و کاربر در پنل خودش می‌بیند", async ({ browser }) => {
  test.setTimeout(150_000);
  const username = `pay.${RUN}`;
  const password = "Pay-Pass-2026x";
  const last = `مالی ${RUN}`;
  const project = `پروژه مالی ${RUN}`;
  const reason = `تنخواه خرید کابل ${RUN}`;

  const admin = await newSession(browser, ADMIN, ADMIN_PASSWORD);
  await createProject(admin, project);
  await createUser(admin, { username, password, first: "کامران", last, project });

  // پیام خصوصی با دو فایل (تصویر و PDF)
  await admin.goto("/chat");
  await admin.getByRole("button", { name: "پیام خصوصی" }).click();
  const pick = admin.getByRole("dialog", { name: "پیام خصوصی" });
  await pick.getByLabel("جستجوی کاربر").fill(last);
  await pick.getByLabel(`کامران ${last}`).check();
  await pick.getByRole("button", { name: "شروع گفتگو" }).click();
  await admin.getByLabel("پیوست فایل").first().setInputFiles([
    { name: "نقشه-طبقه.png", mimeType: "image/png", buffer: PNG },
    { name: "فاکتور.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%test\n") },
  ]);
  await expect(admin.getByRole("list", { name: "فایل‌های انتخاب‌شده" })).toContainText("فاکتور.pdf");
  await admin.getByLabel("متن پیام").fill("نقشه و فاکتور پیوست شد");
  await admin.getByRole("button", { name: "ارسال" }).click();
  await expect(admin.getByRole("img", { name: "نقشه-طبقه.png" })).toBeVisible();

  // ثبت پرداخت
  await admin.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: "مالی", exact: true }).click();
  await admin.getByRole("button", { name: "ثبت پرداخت" }).first().click();
  const form = admin.getByRole("dialog", { name: "ثبت پرداخت" });
  await form.getByLabel("پرداخت به").selectOption({ label: `کامران ${last} (${username})` });
  await form.getByLabel("مبلغ (تومان)").fill("۲۵۰۰۰۰۰");
  await expect(form.getByLabel("مبلغ (تومان)")).toHaveValue("۲٬۵۰۰٬۰۰۰");
  await form.getByLabel("بابت").fill(reason);
  await form.getByLabel("روش پرداخت").selectOption({ label: "نقدی" });
  await form.getByLabel(/پروژه/).selectOption({ label: project });
  await form.getByRole("button", { name: "ذخیره" }).click();
  await expect(form).toBeHidden();
  await expect(admin.getByRole("row").filter({ hasText: reason })).toContainText("۲٬۵۰۰٬۰۰۰ تومان");

  // کاربر: فایل‌ها در گفتگو، و پرداخت در بخش مالی
  const user = await newSession(browser, username, password);
  await user.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: /پیام‌ها/ }).click();
  await user.getByRole("link", { name: /مدیر/ }).first().click();
  await expect(user.locator("p", { hasText: "نقشه و فاکتور پیوست شد" })).toBeVisible();
  const image = user.getByRole("img", { name: "نقشه-طبقه.png" });
  await expect(image).toBeVisible();
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);
  const [download] = await Promise.all([user.waitForEvent("download"), user.getByRole("link", { name: /فاکتور\.pdf/ }).click()]);
  expect(download.suggestedFilename()).toBe("فاکتور.pdf");

  await user.getByRole("navigation", { name: "منوی اصلی" }).getByRole("link", { name: "مالی", exact: true }).click();
  await expect(user.getByRole("heading", { name: "مالی — پرداخت‌های من" })).toBeVisible();
  await expect(user.getByTestId("payments-total")).toHaveText("۲٬۵۰۰٬۰۰۰ تومان");
  const row = user.getByRole("row").filter({ hasText: reason });
  await expect(row).toContainText("نقدی");
  await expect(row).toContainText(project);
  await expect(user.getByRole("button", { name: "ثبت پرداخت" })).toHaveCount(0);
  await expect(user.getByRole("button", { name: "ویرایش" })).toHaveCount(0);
});
