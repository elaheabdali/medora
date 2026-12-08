import { jalaaliMonthLength, toGregorian, toJalaali } from "jalaali-js";
import type { AppLocale } from "@/i18n/routing";

/**
 * Locale-aware date formatting.
 * FA renders the Jalali (Persian) calendar with Persian digits and month
 * names; EN renders the Gregorian calendar via Intl. This mirrors how the
 * product will behave for Iranian users in later phases (booking engine).
 */

export const JALALI_MONTHS_FA = [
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

/* ------------------------------------------------------------------ */
/* Booking-engine date helpers (Phase 3).                              */
/*                                                                     */
/* Appointments are keyed by a *local Gregorian* date key             */
/* ("YYYY-MM-DD") + "HH:MM" time. The Jalali calendar is a display    */
/* layer over the same underlying dates: FA renders Jalali months,    */
/* EN renders Gregorian months, both resolve to identical date keys.  */
/* ------------------------------------------------------------------ */

/** Local date key "YYYY-MM-DD" for a Date (never UTC — clinic-local). */
export function dateKeyOf(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parse a "YYYY-MM-DD" date key back to a local Date at midnight. */
export function parseDateKey(key: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (dateKeyOf(date) !== key) return undefined; // rejects e.g. 2026-02-31
  return date;
}

/** A Date at a "HH:MM" time on the given local date. */
export function slotDateTime(date: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return d;
}

/** Add whole days to a date (local, DST-safe enough for day arithmetic). */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export interface JalaliParts {
  jy: number;
  jm: number;
  jd: number;
}

/** Jalali (jy, jm 1-12, jd) parts of a Gregorian Date. */
export function toJalaliParts(date: Date): JalaliParts {
  return toJalaali(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Gregorian Date for a Jalali (jy, jm, jd). */
export function fromJalaliParts(jy: number, jm: number, jd: number): Date {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return new Date(gy, gm - 1, gd);
}

/** Number of days in a Jalali month (29–31). */
export function jalaliMonthDays(jy: number, jm: number): number {
  return jalaaliMonthLength(jy, jm);
}

/**
 * Jalali parts of a stored ISO Gregorian date key ("YYYY-MM-DD").
 * Returns undefined for an empty or impossible key — the form treats
 * that as "no date chosen" instead of guessing.
 */
export function isoToJalaliParts(iso: string): JalaliParts | undefined {
  const date = parseDateKey(iso);
  return date ? toJalaliParts(date) : undefined;
}

/**
 * ISO Gregorian date key ("YYYY-MM-DD") for Jalali parts, or undefined
 * when the parts are not a real Jalali date. jalaali-js itself rolls
 * an out-of-range day into the next month (e.g. 1404-12-30 becomes
 * 2026-03-21), so the day is checked against the month length first:
 * 30 Esfand is only valid in a leap year.
 */
export function jalaliToIso(jy: number, jm: number, jd: number): string | undefined {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return undefined;
  if (jm < 1 || jm > 12 || jd < 1 || jd > jalaliMonthDays(jy, jm)) return undefined;
  return dateKeyOf(fromJalaliParts(jy, jm, jd));
}

/** Localised month title: "آذر ۱۴۰۵" in FA, "December 2026" in EN. */
export function formatMonthTitle(year: number, monthIndex: number, locale: AppLocale, jalali?: JalaliParts): string {
  if (locale === "fa" && jalali) {
    return `${JALALI_MONTHS_FA[jalali.jm - 1]} ${toFaDigits(jalali.jy)}`;
  }
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(year, monthIndex, 1));
}

/** Day-of-month label in locale digits (calendar grid cells). */
export function formatDayNumber(date: Date, locale: AppLocale): string {
  if (locale === "fa") return toFaDigits(toJalaliParts(date).jd);
  return String(date.getDate());
}
