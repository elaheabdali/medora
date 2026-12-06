import { describe, expect, it } from "vitest";
import { formatDate, formatFee, toFaDigits } from "./dates";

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
