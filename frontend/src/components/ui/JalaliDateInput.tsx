import { useEffect, useState } from "react";

import { daysInJalaliMonth, isoDayToJalali, JALALI_MONTHS, jalaliToIsoDay, todayIso } from "@/lib/date";
import { toEnDigits, toFaDigits } from "@/lib/digits";

interface Props {
  id?: string;
  /** YYYY-MM-DD میلادی */
  value: string | null;
  onChange: (isoDay: string | null) => void;
  allowEmpty?: boolean;
  invalid?: boolean;
  label?: string;
}

const select =
  "h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900 focus:border-brand-500 focus:outline-none";

/** ورودی تاریخ شمسی بدون ساعت. خروجی YYYY-MM-DD میلادی است. */
export function JalaliDateInput({ id, value, onChange, allowEmpty, invalid, label = "تاریخ" }: Props) {
  const [parts, setParts] = useState(() => (value ? isoDayToJalali(value) : null));

  useEffect(() => {
    setParts(value ? isoDayToJalali(value) : null);
  }, [value]);

  function update(next: Partial<{ year: number; month: number; day: number }>) {
    const base = parts ?? isoDayToJalali(todayIso())!;
    const merged = { ...base, ...next };
    merged.day = Math.min(merged.day, daysInJalaliMonth(merged.year, merged.month));
    setParts(merged);
    onChange(jalaliToIsoDay(merged.year, merged.month, merged.day));
  }

  if (!parts) {
    return (
      <button
        id={id}
        type="button"
        className="h-10 rounded-lg border border-dashed border-slate-300 px-3 text-sm text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
        onClick={() => update({})}
      >
        تعیین تاریخ
      </button>
    );
  }

  const days = daysInJalaliMonth(parts.year, parts.month);
  return (
    <div className="flex flex-wrap items-center gap-2" aria-invalid={invalid || undefined} role="group" aria-label={label}>
      <select id={id} aria-label="روز" className={select} value={parts.day} onChange={(e) => update({ day: Number(e.target.value) })}>
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>{toFaDigits(d)}</option>
        ))}
      </select>
      <select aria-label="ماه" className={select} value={parts.month} onChange={(e) => update({ month: Number(e.target.value) })}>
        {JALALI_MONTHS.map((name, i) => (
          <option key={name} value={i + 1}>{name}</option>
        ))}
      </select>
      <input
        aria-label="سال"
        inputMode="numeric"
        className={`${select} w-20 text-center`}
        value={toFaDigits(parts.year)}
        onChange={(e) => {
          const y = Number(toEnDigits(e.target.value).replace(/\D/g, ""));
          if (y >= 1300 && y <= 1500) update({ year: y });
        }}
      />
      {allowEmpty && (
        <button
          type="button"
          className="text-sm text-slate-500 underline-offset-4 hover:underline"
          onClick={() => {
            setParts(null);
            onChange(null);
          }}
        >
          حذف تاریخ
        </button>
      )}
    </div>
  );
}
