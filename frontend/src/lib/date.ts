/**
 * تاریخ‌ها از API به‌صورت ISO (UTC) می‌آیند و فقط هنگام نمایش به شمسی و وقت تهران تبدیل می‌شوند.
 * ورودی شمسی کاربر پیش از ارسال به ISO میلادی تبدیل می‌شود.
 */
import {
  format as formatJalali,
  formatDistanceToNow,
  getDate,
  getMonth,
  getYear,
  isValid,
  newDate,
} from "date-fns-jalali";
import { faIR } from "date-fns-jalali/locale";

import { toFaDigits } from "./digits";

export const JALALI_MONTHS = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
];

function parse(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isValid(d) ? d : null;
}

/** ۱۴۰۵/۰۹/۱۰ */
export function formatDate(value: string | Date | null | undefined): string {
  const d = parse(value);
  return d ? toFaDigits(formatJalali(d, "yyyy/MM/dd")) : "—";
}

/** ۱۰ آذر ۱۴۰۵، ۱۴:۳۰ */
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = parse(value);
  return d ? toFaDigits(formatJalali(d, "d MMMM yyyy، HH:mm", { locale: faIR })) : "—";
}

/** «۳ ساعت پیش» */
export function formatRelative(value: string | Date | null | undefined): string {
  const d = parse(value);
  return d ? toFaDigits(formatDistanceToNow(d, { addSuffix: true, locale: faIR })) : "—";
}

export interface JalaliParts {
  year: number;
  month: number; // ۱ تا ۱۲
  day: number;
  hour: number;
  minute: number;
}

export function toJalaliParts(value: string | Date): JalaliParts {
  const d = value instanceof Date ? value : new Date(value);
  return { year: getYear(d), month: getMonth(d) + 1, day: getDate(d), hour: d.getHours(), minute: d.getMinutes() };
}

/** اجزای شمسی (به وقت محلی مرورگر) را به رشته ISO میلادی تبدیل می‌کند؛ تاریخ نامعتبر = null */
export function jalaliPartsToIso(p: JalaliParts): string | null {
  if (p.month < 1 || p.month > 12 || p.day < 1 || p.day > 31) return null;
  const d = newDate(p.year, p.month - 1, p.day, p.hour, p.minute);
  if (!isValid(d)) return null;
  // newDate روزهای خارج از ماه را به ماه بعد می‌برد؛ آن را نامعتبر می‌دانیم
  if (getMonth(d) !== p.month - 1 || getDate(d) !== p.day) return null;
  return d.toISOString();
}

export function daysInJalaliMonth(year: number, month: number): number {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  const leapCheck = newDate(year, 11, 30);
  return getMonth(leapCheck) === 11 ? 30 : 29;
}

// ---------------------------------------------------------------- تاریخ بدون ساعت (YYYY-MM-DD)

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** «۲۰۲۶-۰۳-۲۱» را به‌صورت روز محلی می‌خواند (نه نیمه‌شب UTC) تا در هیچ منطقه زمانی یک روز جابه‌جا نشود. */
export function parseDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isValid(d) ? d : null;
}

export function toIsoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** امروز به وقت محلی، YYYY-MM-DD */
export function todayIso(): string {
  return toIsoDay(new Date());
}

/** ۱۴۰۵/۰۱/۰۱ */
export function formatDay(value: string | null | undefined): string {
  return formatDate(parseDay(value));
}

/** ۱ فروردین ۱۴۰۵ */
export function formatDayLong(value: string | null | undefined): string {
  const d = parseDay(value);
  return d ? toFaDigits(formatJalali(d, "d MMMM yyyy", { locale: faIR })) : "—";
}

/** اجزای شمسی به YYYY-MM-DD میلادی؛ نامعتبر = null */
export function jalaliToIsoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = newDate(year, month - 1, day);
  if (!isValid(d) || getMonth(d) !== month - 1 || getDate(d) !== day) return null;
  return toIsoDay(d);
}

export function isoDayToJalali(value: string): { year: number; month: number; day: number } | null {
  const d = parseDay(value);
  return d ? { year: getYear(d), month: getMonth(d) + 1, day: getDate(d) } : null;
}
