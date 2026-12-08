import { describe, expect, it } from "vitest";
import { formatDate, formatFee, isoToJalaliParts, jalaliToIso, toFaDigits } from "./dates";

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
