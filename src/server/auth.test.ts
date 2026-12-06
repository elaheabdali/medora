import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { findUserByPhone } from "@/lib/users";
import {
  createSessionValue,
  isDemoOtp,
  parseSessionValue,
  requestOtp,
  verifyOtp,
} from "./auth";

beforeAll(() => {
  process.env.DEMO_OTP = "true";
});

describe("OTP flow", () => {
  it("rejects an unregistered phone with the distinct unknown_user error", () => {
    expect(requestOtp("09129999999")).toEqual({ ok: false, error: "unknown_user" });
  });

  it("demo mode is on in tests and returns a 5-digit demo code", () => {
    expect(isDemoOtp()).toBe(true);
    const result = requestOtp("09120000001");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.demoCode).toMatch(/^\d{5}$/);
  });

  it("verifies the correct code once, then the code is consumed", () => {
    const result = requestOtp("09120000003");
    if (!result.ok || !result.demoCode) throw new Error("expected a demo code");
    expect(verifyOtp("09120000003", "00000")).toBeUndefined();
    const user = verifyOtp("09120000003", result.demoCode);
    expect(user?.id).toBe("u_secretary");
    expect(user?.role).toBe("secretary");
    expect(user?.clinicId).toBe("pars-clinic");
    // Same code cannot be replayed.
    expect(verifyOtp("09120000003", result.demoCode)).toBeUndefined();
  });

  it("verify without a prior request fails", () => {
    expect(verifyOtp("09120000004", "12345")).toBeUndefined();
  });

  it("rate-limits repeated code requests per phone", () => {
    const phone = "09120000002";
    expect(requestOtp(phone).ok).toBe(true);
    expect(requestOtp(phone).ok).toBe(true);
    expect(requestOtp(phone).ok).toBe(true);
    expect(requestOtp(phone)).toEqual({ ok: false, error: "rate_limited" });
  });
});

describe("session cookie value", () => {
  it("round-trips user id, phone, role and clinic binding", () => {
    const doctor = findUserByPhone("09120000002");
    if (!doctor) throw new Error("seed doctor missing");
    const session = parseSessionValue(createSessionValue(doctor));
    expect(session?.userId).toBe("u_doctor");
    expect(session?.phone).toBe("09120000002");
    expect(session?.role).toBe("doctor");
    expect(session?.clinicId).toBe("pars-clinic");
  });

  it("rejects missing and garbage values", () => {
    expect(parseSessionValue(undefined)).toBeUndefined();
    expect(parseSessionValue("")).toBeUndefined();
    expect(parseSessionValue("not-a-session")).toBeUndefined();
  });

  it("rejects a tampered payload (role escalation attempt)", () => {
    const patient = findUserByPhone("09120000001");
    if (!patient) throw new Error("seed patient missing");
    const value = createSessionValue(patient);
    const [, sig] = value.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ userId: "u_patient", phone: patient.phone, role: "admin", exp: Date.now() + 60_000 }),
    ).toString("base64url");
    expect(parseSessionValue(`${forgedPayload}.${sig}`)).toBeUndefined();
  });

  it("rejects an expired session even with a valid signature", () => {
    const secret = process.env.AUTH_SECRET ?? "medora-dev-secret-do-not-use-in-production";
    const body = Buffer.from(
      JSON.stringify({ userId: "u_patient", phone: "09120000001", role: "patient", exp: Date.now() - 1000 }),
    ).toString("base64url");
    const sig = createHmac("sha256", secret).update(body).digest("base64url");
    expect(parseSessionValue(`${body}.${sig}`)).toBeUndefined();
  });
});
