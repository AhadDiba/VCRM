import { expect, test } from "@playwright/test";

import { ADMIN, ADMIN_PASSWORD, createProject, createUser, login, logout, RUN } from "./helpers";

test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD تعریف نشده است.");

test("ابزار و کالای تحویلی: تحویل ابزار در پروژه، بازگشت، و تأیید دریافت کالا توسط تحویل‌گیرنده", async ({ page }) => {
  test.setTimeout(120_000);
  const username = `tools.${RUN}`;
  const password = "Tools-Pass-2026x";
  const last = `ابزار ${RUN}`;
  const project = `پروژه ابزار ${RUN}`;
  const tool = `دریل ${RUN}`;
  const item = `کابل شبکه ${RUN}`;

  await login(page, ADMIN, ADMIN_PASSWORD);
  await createProject(page, project, `کرج، گوهردشت ${RUN}`);
  await createUser(page, { username, password, first: "بهرام", last, project });

  // ابزار: تعریف و تحویل در پروژه
  const nav = page.getByRole("navigation", { name: "منوی اصلی" });
  await nav.getByRole("link", { name: "ابزار", exact: true }).click();
  await page.getByRole("button", { name: "تعریف ابزار" }).first().click();
  const toolForm = page.getByRole("dialog", { name: "تعریف ابزار" });
  await toolForm.getByLabel("نام ابزار").fill(tool);
  await toolForm.getByLabel(/کد یا شماره سریال/).fill(`TL-${RUN}`);
  await toolForm.getByRole("button", { name: "ذخیره" }).click();
  await expect(toolForm).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: tool });
  await expect(row).toContainText("در انبار");
  await row.getByRole("button", { name: "تحویل" }).click();
  const handover = page.getByRole("dialog", { name: `تحویل ${tool}` });
  await handover.getByLabel("تحویل به").selectOption({ label: `بهرام ${last} (${username})` });
  await handover.getByLabel("پروژه").selectOption({ label: project });
  await handover.getByLabel(/توضیح/).fill("همراه با کیف");
  await handover.getByRole("button", { name: "ثبت تحویل" }).click();
  await expect(handover).toBeHidden();
  await expect(row).toContainText("تحویل‌شده");
  await expect(row).toContainText(`بهرام ${last}`);
  await expect(row).toContainText(project);

  // کالای تحویلی
  await nav.getByRole("link", { name: "کالاهای تحویلی" }).click();
  await page.getByRole("button", { name: "ثبت تحویل کالا" }).first().click();
  const delivery = page.getByRole("dialog", { name: "ثبت تحویل کالا" });
  await delivery.getByLabel("نام کالا").fill(item);
  await delivery.getByLabel("مقدار").fill("۳۰۵");
  await delivery.getByLabel("واحد").fill("متر");
  await delivery.getByLabel("تحویل‌گیرنده").selectOption({ label: `بهرام ${last} (${username})` });
  await delivery.getByLabel(/پروژه/).selectOption({ label: project });
  await delivery.getByRole("button", { name: "ذخیره" }).click();
  await expect(delivery).toBeHidden();
  const card = page.locator("div").filter({ hasText: item }).filter({ hasText: "در انتظار تأیید" }).last();
  await expect(card).toContainText("۳۰۵ متر");
  await logout(page);

  // تحویل‌گیرنده: بنر داشبورد، تأیید دریافت، ابزارهای من و صفحه پروژه
  await login(page, username, password);
  await expect(page.getByRole("link", { name: /کالا به شما تحویل شده/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /کالاهای تحویلی/ })).toContainText("۱");
  await page.getByRole("link", { name: /کالا به شما تحویل شده/ }).click();
  await page.getByRole("button", { name: "✓ دریافت کردم" }).click();
  await expect(page.getByText("دریافت کالا تأیید شد.")).toBeVisible();
  await expect(page.getByText("موردی با این فیلترها پیدا نشد")).toBeVisible();
  await page.getByLabel("وضعیت").selectOption({ label: "همه وضعیت‌ها" });
  await expect(page.locator("main span", { hasText: /^دریافت تأیید شد$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /کالاهای تحویلی/ })).not.toContainText("۱");

  await nav.getByRole("link", { name: "ابزارهای من" }).click();
  await expect(page.getByText(tool)).toBeVisible();
  await expect(page.getByText(`پروژه ${project}`)).toBeVisible();
  await nav.getByRole("link", { name: project }).click();
  await expect(page.getByText(`کرج، گوهردشت ${RUN}`)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: tool })).toContainText(`تحویل بهرام ${last}`);
  await logout(page);

  // مدیر: تأیید دیده می‌شود؛ بازگشت ابزار و تاریخچه
  await login(page, ADMIN, ADMIN_PASSWORD);
  await page.goto(`/deliveries?q=${encodeURIComponent(item)}`);
  await expect(page.locator("main span", { hasText: /^دریافت تأیید شد$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "ویرایش" })).toHaveCount(0);
  await page.goto(`/tools?q=${encodeURIComponent(tool)}`);
  await page.getByRole("button", { name: "ثبت بازگشت" }).click();
  const back = page.getByRole("dialog", { name: `بازگشت ${tool}` });
  await back.getByLabel(/توضیح/).fill("سالم برگشت");
  await back.getByRole("button", { name: "ثبت بازگشت" }).click();
  await expect(back).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: tool })).toContainText("در انبار");
  await page.getByRole("button", { name: "تاریخچه" }).click();
  const history = page.getByRole("dialog", { name: `تاریخچه ${tool}` });
  await expect(history).toContainText(`بهرام ${last}`);
  await expect(history).toContainText("همراه با کیف");
  await expect(history).toContainText("سالم برگشت");
  await expect(history).toContainText("بازگشته");
});
