import { describe, expect, it } from "vitest";
import {
  TenantAccessError,
  assertTenantContext,
  getClinicInScope,
  getDoctorInScope,
  listClinics,
  listDoctors,
  listStaff,
  resolveClinicScope,
  tenantContextForUser,
  type TenantContext,
} from "./tenant";
import { findUserByPhone, type User } from "./users";

function user(phone: string): User {
  const u = findUserByPhone(phone);
  if (!u) throw new Error(`seed user missing: ${phone}`);
  return u;
}

function ctxFor(phone: string): TenantContext {
  const ctx = tenantContextForUser(user(phone));
  if (!ctx) throw new Error(`no tenant context for ${phone}`);
  return ctx;
}

const doctorCtx = () => ctxFor("09120000002"); // doctor @ pars-clinic
const secretaryCtx = () => ctxFor("09120000003"); // secretary @ pars-clinic
const adminCtx = () => ctxFor("09120000004"); // platform admin

describe("tenantContextForUser", () => {
  it("binds doctor and secretary to their own clinic", () => {
    expect(doctorCtx()).toEqual({ kind: "tenant", clinicId: "pars-clinic", userId: "u_doctor" });
    expect(secretaryCtx()).toEqual({ kind: "tenant", clinicId: "pars-clinic", userId: "u_secretary" });
  });

  it("gives the platform admin a cross-tenant platform context", () => {
    expect(adminCtx()).toEqual({ kind: "platform", userId: "u_admin" });
  });

  it("gives patients no tenant context (they are not tenant-bound)", () => {
    expect(tenantContextForUser(user("09120000001"))).toBeUndefined();
  });
});

describe("tenant isolation — doctor lists", () => {
  it("a tenant context only ever lists its own clinic's doctors", () => {
    const doctors = listDoctors(doctorCtx());
    expect(doctors.length).toBeGreaterThan(0);
    expect(doctors.every((d) => d.clinicId === "pars-clinic")).toBe(true);
  });

  it("secretary sees exactly the same tenant scope as the clinic's doctor", () => {
    expect(listDoctors(secretaryCtx()).map((d) => d.id)).toEqual(
      listDoctors(doctorCtx()).map((d) => d.id),
    );
  });

  it("no clinic's doctors leak into another tenant's list", () => {
    const parsIds = new Set(listDoctors(doctorCtx()).map((d) => d.id));
    const all = listDoctors(adminCtx());
    const foreign = all.filter((d) => d.clinicId !== "pars-clinic");
    expect(foreign.length).toBeGreaterThan(0);
    for (const d of foreign) expect(parsIds.has(d.id)).toBe(false);
  });

  it("platform context lists all doctors, and can narrow to one clinic", () => {
    expect(listDoctors(adminCtx()).length).toBe(14);
    const sina = listDoctors(adminCtx(), "sina-clinic");
    expect(sina.length).toBeGreaterThan(0);
    expect(sina.every((d) => d.clinicId === "sina-clinic")).toBe(true);
  });
});

describe("tenant isolation — forged / mismatched requests are rejected", () => {
  it("a tenant asking for another clinic's doctor list throws", () => {
    expect(() => listDoctors(doctorCtx(), "sina-clinic")).toThrow(TenantAccessError);
    expect(() => listDoctors(secretaryCtx(), "mehr-clinic")).toThrow(TenantAccessError);
  });

  it("a tenant explicitly asking for its own clinic is allowed", () => {
    expect(resolveClinicScope(doctorCtx(), "pars-clinic")).toBe("pars-clinic");
    expect(listDoctors(doctorCtx(), "pars-clinic").length).toBe(listDoctors(doctorCtx()).length);
  });

  it("fetching another tenant's doctor by id is rejected, not returned", () => {
    // dr-amir-naderi belongs to sina-clinic.
    expect(() => getDoctorInScope(doctorCtx(), "dr-amir-naderi")).toThrow(TenantAccessError);
    expect(() => getDoctorInScope(secretaryCtx(), "dr-amir-naderi")).toThrow(TenantAccessError);
  });

  it("fetching an own-tenant doctor by id works; unknown ids return undefined", () => {
    expect(getDoctorInScope(doctorCtx(), "dr-sara-mohammadi")?.id).toBe("dr-sara-mohammadi");
    expect(getDoctorInScope(doctorCtx(), "dr-nobody")).toBeUndefined();
    expect(getDoctorInScope(adminCtx(), "dr-amir-naderi")?.clinicId).toBe("sina-clinic");
  });

  it("clinics: tenant sees only its own; cross-tenant fetch is rejected", () => {
    expect(listClinics(doctorCtx()).map((c) => c.id)).toEqual(["pars-clinic"]);
    expect(listClinics(adminCtx()).length).toBe(3);
    expect(() => getClinicInScope(doctorCtx(), "mehr-clinic")).toThrow(TenantAccessError);
    expect(getClinicInScope(doctorCtx(), "pars-clinic").id).toBe("pars-clinic");
    expect(getClinicInScope(adminCtx(), "mehr-clinic").id).toBe("mehr-clinic");
  });

  it("staff lists are tenant-scoped too", () => {
    const staff = listStaff(secretaryCtx());
    expect(staff.length).toBeGreaterThan(0);
    expect(staff.every((u) => u.clinicId === "pars-clinic")).toBe(true);
    expect(() => listStaff(secretaryCtx(), "sina-clinic")).toThrow(TenantAccessError);
  });

  it("platform context asking for an unknown clinic is rejected", () => {
    expect(() => listDoctors(adminCtx(), "no-such-clinic")).toThrow(TenantAccessError);
  });
});

describe("assertTenantContext — forged contexts are rejected", () => {
  it("rejects null, non-objects and malformed shapes", () => {
    expect(() => assertTenantContext(null)).toThrow(TenantAccessError);
    expect(() => assertTenantContext("pars-clinic")).toThrow(TenantAccessError);
    expect(() => assertTenantContext({ kind: "tenant", userId: "u_doctor" })).toThrow(TenantAccessError);
    expect(() => assertTenantContext({ kind: "superuser", userId: "u_admin", clinicId: "pars-clinic" })).toThrow(
      TenantAccessError,
    );
  });

  it("rejects a tenant context naming a non-existent clinic", () => {
    expect(() => assertTenantContext({ kind: "tenant", userId: "u_doctor", clinicId: "forged-clinic" })).toThrow(
      TenantAccessError,
    );
  });

  it("accepts well-formed tenant and platform contexts", () => {
    expect(assertTenantContext({ kind: "tenant", userId: "u_doctor", clinicId: "pars-clinic" })).toEqual({
      kind: "tenant",
      clinicId: "pars-clinic",
      userId: "u_doctor",
    });
    expect(assertTenantContext({ kind: "platform", userId: "u_admin" })).toEqual({
      kind: "platform",
      userId: "u_admin",
    });
  });
});
