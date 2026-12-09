import { describe, expect, it } from "vitest";
import {
  clinicWeekday,
  dateKeyOf,
  formatDate,
  formatFee,
  isoToJalaliParts,
  jalaliToIso,
  parseDateKey,
  slotDateTime,
  timeKeyOf,
  toFaDigits,
  weekdayOfKey,
} from "./dates";

describe("clinic timezone anchor (Asia/Tehran)", () => {
  it("reads a slot time as Tehran wall time, not server-local time", () => {
    // 10:00 on 2026-12-05 in Tehran is 06:30 UTC (UTC+3:30, no DST).
    // On a UTC server the old setHours implementation returned 10:00 UTC.
    const slot = slotDateTime(parseDateKey("2026-12-05") as Date, "10:00");
    expect(slot.toISOString()).toBe("2026-12-05T06:30:00.000Z");
    expect(slotDateTime(parseDateKey("2026-12-08") as Date, "16:00").toISOString()).toBe(
      "2026-12-08T12:30:00.000Z",
    );
  });

  it("derives the date key from the Tehran calendar date", () => {
    // 21:00 UTC on Dec 4 is 00:30 Tehran on Dec 5.
    expect(dateKeyOf(new Date(Date.UTC(2026, 11, 4, 21, 0)))).toBe("2026-12-05");
    // 20:00 UTC on Dec 5 is 23:30 Tehran on Dec 5.
    expect(dateKeyOf(new Date(Date.UTC(2026, 11, 5, 20, 0)))).toBe("2026-12-05");
  });

  it("reads wall-clock time and weekday in Tehran", () => {
    // 06:30 UTC on Saturday Dec 5 is 10:00 Tehran, still Saturday.
    expect(timeKeyOf(new Date(Date.UTC(2026, 11, 5, 6, 30)))).toBe("10:00");
    expect(clinicWeekday(new Date(Date.UTC(2026, 11, 5, 6, 30)))).toBe(6);
    // 21:00 UTC on Friday Dec 4 is 00:30 Tehran on Saturday Dec 5.
    expect(clinicWeekday(new Date(Date.UTC(2026, 11, 4, 21, 0)))).toBe(6);
  });

  it("weekdayOfKey reads the weekday of a date key without any timezone", () => {
    expect(weekdayOfKey("2026-12-05")).toBe(6); // Saturday
    expect(weekdayOfKey("2026-12-08")).toBe(2); // Tuesday
    expect(weekdayOfKey("2026-02-31")).toBeUndefined();
    expect(weekdayOfKey("not-a-date")).toBeUndefined();
  });
});

describe("formatDate", () => {
  it("renders the Jalali calendar in FA", () => {
    // 2026-12-06 Gregorian = 15 Azar 1405 Jalali.
    expect(formatDate(new Date(2026, 11, 6), "fa")).toBe("۱۵ آذر ۱۴۰۵");
  });

  it("renders the Gregorian calendar in EN", () => {
    expect(formatDate(new Date(2026, 11, 6), "en")).toBe("Dec 6, 2026");
  });
});

describe("digits and fees", () => {
  it("converts Latin digits to Persian digits", () => {
    expect(toFaDigits("1405")).toBe("۱۴۰۵");
    expect(toFaDigits(42)).toBe("۴۲");
  });

  it("groups fees per locale", () => {
    expect(formatFee(350000, "en")).toBe("350,000");
    expect(formatFee(350000, "fa")).toBe("۳۵۰٬۰۰۰");
  });
});

describe("Jalali birth-date conversion", () => {
  it("round-trips ISO keys through Jalali parts", () => {
    // Seed profile birth date: 1994-05-17 = 27 Ordibehesht 1373.
    expect(isoToJalaliParts("1994-05-17")).toEqual({ jy: 1373, jm: 2, jd: 27 });
    expect(jalaliToIso(1373, 2, 27)).toBe("1994-05-17");
    expect(isoToJalaliParts("2026-12-06")).toEqual({ jy: 1405, jm: 9, jd: 15 });
    expect(jalaliToIso(1405, 9, 15)).toBe("2026-12-06");
  });

  it("handles Esfand in leap and non-leap years", () => {
    // 1403 is a Jalali leap year: 30 Esfand exists.
    expect(jalaliToIso(1403, 12, 30)).toBe("2025-03-20");
    expect(isoToJalaliParts("2025-03-20")).toEqual({ jy: 1403, jm: 12, jd: 30 });
    // 1404 is not a leap year: Esfand has 29 days.
    expect(jalaliToIso(1404, 12, 29)).toBe("2026-03-20");
    expect(isoToJalaliParts("2026-03-20")).toEqual({ jy: 1404, jm: 12, jd: 29 });
  });

  it("rejects impossible Jalali dates", () => {
    // 30 Esfand in a non-leap year (jalaali-js alone would roll it over
    // to the next month, so the day is checked against the month length).
    expect(jalaliToIso(1404, 12, 30)).toBeUndefined();
    expect(jalaliToIso(1405, 13, 1)).toBeUndefined();
    expect(jalaliToIso(1405, 0, 1)).toBeUndefined();
    expect(jalaliToIso(1405, 1, 0)).toBeUndefined();
    expect(jalaliToIso(1405, 1, 32)).toBeUndefined();
    expect(jalaliToIso(1405, 7, 31)).toBeUndefined(); // Mehr has 30 days
  });

  it("rejects empty or impossible ISO keys", () => {
    expect(isoToJalaliParts("")).toBeUndefined();
    expect(isoToJalaliParts("not-a-date")).toBeUndefined();
    expect(isoToJalaliParts("2026-02-31")).toBeUndefined();
  });
});
