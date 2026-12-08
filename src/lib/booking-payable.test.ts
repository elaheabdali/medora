import { describe, expect, it } from "vitest";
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
 */
describe("isPayableAppointment", () => {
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
  ] as const)("status=%s paymentStatus=%s -> %s", (status, paymentStatus, expected) => {
    expect(isPayableAppointment({ status, paymentStatus })).toBe(expected);
  });
});
