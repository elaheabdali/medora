import { describe, expect, it } from "vitest";
import { bookingErrorCode, bookingErrorResponse } from "./booking-api";
import { staffErrorResponse } from "./staff-api";

/**
 * Cross-layer error recognition (Phase 5).
 *
 * The shared stores are pinned to globalThis and may have been created
 * by another Next.js module layer, whose error classes are distinct
 * copies — an error thrown by a store method can fail `instanceof` in
 * this layer while being a perfectly good BookingError. These tests
 * simulate that foreign error (same name + code, different class) and
 * assert the mappers still produce the right status/code.
 */

function foreignError(name: string, code: string): Error {
  const error = new Error(code);
  error.name = name;
  (error as { code?: string }).code = code;
  return error;
}

describe("structural error recognition", () => {
  it("bookingErrorCode recognises a foreign BookingError by name + code", () => {
    expect(bookingErrorCode(foreignError("BookingError", "already_checked_in"))).toBe("already_checked_in");
    expect(bookingErrorCode(foreignError("BookingError", "doctor_inactive"))).toBe("doctor_inactive");
    expect(bookingErrorCode(foreignError("BookingError", "nonsense"))).toBeUndefined();
    expect(bookingErrorCode(new Error("plain"))).toBeUndefined();
  });

  it("bookingErrorResponse maps a foreign BookingError to its status", async () => {
    const response = bookingErrorResponse(foreignError("BookingError", "already_checked_in"));
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ error: "already_checked_in" });
  });

  it("staffErrorResponse maps a foreign TenantAccessError to 403", async () => {
    const response = staffErrorResponse(foreignError("TenantAccessError", "tenant_access_denied"));
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ error: "tenant_access_denied" });
  });

  it("staffErrorResponse maps a foreign StaffError by code", async () => {
    const response = staffErrorResponse(foreignError("StaffError", "invalid_hours"));
    expect(response?.status).toBe(400);
    expect(await response?.json()).toEqual({ error: "invalid_hours" });
  });
});
