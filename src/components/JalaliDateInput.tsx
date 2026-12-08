"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  JALALI_MONTHS_FA,
  isoToJalaliParts,
  jalaliMonthDays,
  jalaliToIso,
  toFaDigits,
  toJalaliParts,
} from "@/lib/dates";
import { Select } from "./ui/Field";

/**
 * Jalali date picker (profile birth date, FA locale).
 *
 * Three selects — day, month, year — with Persian month names and
 * Persian digits. The value crossing the boundary is always the stored
 * ISO Gregorian key ("YYYY-MM-DD"): the parent form, the API and the
 * database never see a Jalali string, so no validation, route or
 * migration changes are needed. Day options follow the selected
 * year+month, so an impossible date (30 Esfand in a non-leap year)
 * cannot be picked; a day that becomes invalid when the month or year
 * changes is clamped to the month's last day.
 *
 * State is fully derived: the saved value (from the `value` prop) is
 * what the selects show, and `draft` only holds a half-picked date
 * until it is complete. A half-picked date never overwrites the stored
 * value — only a complete pick, or clearing all three selects, emits.
 */

type PartialParts = { jy?: number; jm?: number; jd?: number };

const MIN_JALALI_YEAR = 1300;

export function JalaliDateInput({
  id,
  value,
  onChange,
}: {
  id: string;
  /** Stored ISO Gregorian date key ("YYYY-MM-DD"), or "" when unset. */
  value: string;
  /** Emits the ISO Gregorian key for the picked Jalali date, or "". */
  onChange: (iso: string) => void;
}) {
  const t = useTranslations("Patient");
  // null = no pick in progress, show the saved value; {} = cleared.
  const [draft, setDraft] = useState<PartialParts | null>(null);

  const saved = isoToJalaliParts(value);
  const parts = draft ?? saved ?? {};

  const currentYear = toJalaliParts(new Date()).jy;
  const years: number[] = [];
  for (let y = currentYear; y >= MIN_JALALI_YEAR; y -= 1) years.push(y);

  const maxDay = parts.jy !== undefined && parts.jm !== undefined ? jalaliMonthDays(parts.jy, parts.jm) : 31;
  const days: number[] = [];
  for (let d = 1; d <= maxDay; d += 1) days.push(d);

  /** Clamp the day when a year/month change shortens the month. */
  const clampDay = (next: PartialParts): PartialParts => {
    if (next.jy !== undefined && next.jm !== undefined && next.jd !== undefined) {
      const max = jalaliMonthDays(next.jy, next.jm);
      if (next.jd > max) return { ...next, jd: max };
    }
    return next;
  };

  const pick = (key: keyof PartialParts) => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = clampDay({ ...parts, [key]: e.target.value === "" ? undefined : Number(e.target.value) });
    if (next.jy !== undefined && next.jm !== undefined && next.jd !== undefined) {
      setDraft(null);
      onChange(jalaliToIso(next.jy, next.jm, next.jd) ?? "");
    } else if (next.jy === undefined && next.jm === undefined && next.jd === undefined) {
      // Every select cleared: unset the stored date.
      setDraft({});
      onChange("");
    } else {
      // Half-picked: hold it in the draft, keep the stored value.
      setDraft(next);
    }
  };

  return (
    <div className="grid grid-cols-3 gap-2">
      <Select id={id} aria-label={t("birthDay")} value={parts.jd !== undefined ? String(parts.jd) : ""} onChange={pick("jd")}>
        <option value="">{t("birthDay")}</option>
        {days.map((d) => (
          <option key={d} value={d}>
            {toFaDigits(d)}
          </option>
        ))}
      </Select>
      <Select
        id={`${id}-month`}
        aria-label={t("birthMonth")}
        value={parts.jm !== undefined ? String(parts.jm) : ""}
        onChange={pick("jm")}
      >
        <option value="">{t("birthMonth")}</option>
        {JALALI_MONTHS_FA.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </Select>
      <Select
        id={`${id}-year`}
        aria-label={t("birthYear")}
        value={parts.jy !== undefined ? String(parts.jy) : ""}
        onChange={pick("jy")}
      >
        <option value="">{t("birthYear")}</option>
        {years.map((y) => (
          <option key={y} value={y}>
            {toFaDigits(y)}
          </option>
        ))}
      </Select>
    </div>
  );
}
