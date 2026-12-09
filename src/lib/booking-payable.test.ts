import { describe, expect, it } from "vitest";
import { addDays, dateKeyOf, parseDateKey, slotDateTime } from "./dates";
import { isPayableAppointment } from "./booking";

/**
 * Pay-button state (reproduces the second production symptom).
 *
 * The appointment booked live on 2026-12-08 was "pending" — its
 * payment trip had already been started — and the patient panel showed
 * NO pay button for it, while older "unpaid" appointments did have
 * one. A pending appointment must stay payable: starting payment again
 * reuses the same open intent (and its pay link) instead of minting a
 * second trip, so there is always a way back to the gateway page.
 *
 * The live Dec 9 follow-up: a still-booked appointment from
 * yesterday showed a pay button under the Past filter — but a past
 * slot can never be attended, so its fee can never be paid. A past
 * slot is not payable whatever its status/payment state is.
 */
describe("isPayableAppointment", () => {
  // Slot times are Tehran wall time, so the instant comes from
  // slotDateTime() and the tests mean the same in any runner
  // timezone. "Future" is 10 days out, "past" is yesterday.
  const future = { dateKey: dateKeyOf(addDays(new Date(), 10)), time: "10:00" };
  const past = { dateKey: dateKeyOf(addDays(new Date(), -1)), time: "10:00" };
  const at = (dateKey: string, time: string): Date => slotDateTime(parseDateKey(dateKey) as Date, time);

  it.each([
    ["booked", "unpaid", true],
    ["booked", "failed", true],
    ["booked", "pending", true],
    ["booked", "paid", false],
    ["booked", "refunded", false],
    ["checked_in", "unpaid", true],
    ["checked_in", "pending", true],
    ["checked_in", "paid", false],
    ["cancelled", "unpaid", false],
    ["completed", "unpaid", false],
  ] as const)("status=%s paymentStatus=%s -> %s (future slot)", (status, paymentStatus, expected) => {
    expect(isPayableAppointment({ status, paymentStatus, ...future }, at(future.dateKey, "09:00"))).toBe(
      expected,
    );
  });

  it.each([
    ["booked", "unpaid"],
    ["booked", "failed"],
    ["booked", "pending"],
    ["checked_in", "unpaid"],
  ] as const)("status=%s paymentStatus=%s -> false (past slot)", (status, paymentStatus) => {
    expect(isPayableAppointment({ status, paymentStatus, ...past }, at(past.dateKey, "11:00"))).toBe(false);
  });

  it("a bad date key is never payable", () => {
    expect(
      isPayableAppointment({ status: "booked", paymentStatus: "unpaid", dateKey: "not-a-date", time: "10:00" }),
    ).toBe(false);
  });
});
