import { useEffect, useState } from "react";

import { daysInJalaliMonth, JALALI_MONTHS, jalaliPartsToIso, toJalaliParts, type JalaliParts } from "@/lib/date";
import { toEnDigits, toFaDigits } from "@/lib/digits";

interface Props {
  id?: string;
  value: string | null;
  onChange: (iso: string | null) => void;
  allowEmpty?: boolean;
  invalid?: boolean;
}

const select =
  "h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900 focus:border-brand-500 focus:outline-none";

/** ورودی تاریخ و ساعت شمسی. خروجی همیشه ISO میلادی است. */
export function JalaliDateTimeInput({ id, value, onChange, allowEmpty, invalid }: Props) {
  const [parts, setParts] = useState<JalaliParts | null>(value ? toJalaliParts(value) : null);

  useEffect(() => {
    setParts(value ? toJalaliParts(value) : null);
  }, [value]);

  function update(next: Partial<JalaliParts>) {
    const base = parts ?? toJalaliParts(new Date());
    const merged = { ...base, ...next };
    merged.day = Math.min(merged.day, daysInJalaliMonth(merged.year, merged.month));
    setParts(merged);
    onChange(jalaliPartsToIso(merged));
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
    <div className="flex flex-wrap items-center gap-2" aria-invalid={invalid || undefined}>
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
      <span className="text-sm text-slate-500">ساعت</span>
      <input
        aria-label="ساعت و دقیقه"
        type="time"
        dir="ltr"
        className={`${select} w-28`}
        value={`${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`}
        onChange={(e) => {
          const [h, m] = e.target.value.split(":").map(Number);
          if (!Number.isNaN(h) && !Number.isNaN(m)) update({ hour: h, minute: m });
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
