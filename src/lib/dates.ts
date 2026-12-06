import { toJalaali } from "jalaali-js";
import type { AppLocale } from "@/i18n/routing";

/**
 * Locale-aware date formatting.
 * FA renders the Jalali (Persian) calendar with Persian digits and month
 * names; EN renders the Gregorian calendar via Intl. This mirrors how the
 * product will behave for Iranian users in later phases (booking engine).
 */

const JALALI_MONTHS_FA = [
  "فروردین",
  "اردیبهشت",
  "خرداد",
  "تیر",
  "مرداد",
  "شهریور",
  "مهر",
  "آبان",
  "آذر",
  "دی",
  "بهمن",
  "اسفند",
];

const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];

export function toFaDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
}

/** Format a date for display: Jalali in FA, Gregorian in EN. */
export function formatDate(date: Date, locale: AppLocale): string {
  if (locale === "fa") {
    const { jy, jm, jd } = toJalaali(date.getFullYear(), date.getMonth() + 1, date.getDate());
    return `${toFaDigits(jd)} ${JALALI_MONTHS_FA[jm - 1]} ${toFaDigits(jy)}`;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

/** Weekday label for a date in the active locale. */
export function formatWeekday(date: Date, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", {
    weekday: "long",
  }).format(date);
}

/** "HH:MM" with Persian digits in FA. */
export function formatTime(hhmm: string, locale: AppLocale): string {
  return locale === "fa" ? toFaDigits(hhmm) : hhmm;
}

/** Localised integer (grouped) — used for fees and review counts. */
export function formatNumber(value: number, locale: AppLocale): string {
  return new Intl.NumberFormat(locale === "fa" ? "fa-IR" : "en-US").format(value);
}

/** Money in Toman with the locale currency word handled by the caller. */
export function formatFee(feeToman: number, locale: AppLocale): string {
  return formatNumber(feeToman, locale);
}
