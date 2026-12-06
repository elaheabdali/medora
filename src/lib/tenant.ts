import { CLINICS, DOCTORS } from "./seed";
import type { Clinic, Doctor } from "./types";
import { USERS, type User } from "./users";

/**
 * Tenant-scoping data-access layer (Phase 2 centerpiece).
 *
 * Clinic = tenant. Every tenant-bound query in Medora goes through this
 * module and requires a TenantContext — there is no unscoped accessor for
 * tenant data. The rules enforced here:
 *
 * - A tenant context (doctor/secretary) can only ever see its own clinic.
 *   Asking for another clinic — by listing with a foreign clinicId, or by
 *   fetching a record that belongs to another tenant — is rejected with
 *   TenantAccessError, never silently widened.
 * - A platform context (admin) is cross-tenant and may optionally narrow
 *   to a single clinic.
 * - Patients have no tenant context at all (they are not tenant-bound).
 *
 * Contexts are validated (assertTenantContext): a forged context naming a
 * non-existent clinic, or with a malformed shape, is rejected.
 */

export class TenantAccessError extends Error {
  readonly code = "tenant_access_denied";
  constructor(message = "Tenant access denied") {
    super(message);
    this.name = "TenantAccessError";
  }
}

export type TenantContext =
  | { kind: "tenant"; clinicId: string; userId: string }
  | { kind: "platform"; userId: string };

/** Build the tenant context for a signed-in user. Patients get none. */
export function tenantContextForUser(user: User): TenantContext | undefined {
  if (user.role === "admin") return { kind: "platform", userId: user.id };
  if (user.role === "doctor" || user.role === "secretary") {
    if (!user.clinicId) {
      throw new TenantAccessError(`User ${user.id} is tenant-bound but has no clinicId`);
    }
    return { kind: "tenant", clinicId: user.clinicId, userId: user.id };
  }
  return undefined;
}

/** Validate an untrusted context object (e.g. rebuilt from a session). */
export function assertTenantContext(value: unknown): TenantContext {
  if (typeof value !== "object" || value === null) {
    throw new TenantAccessError("Missing tenant context");
  }
  const ctx = value as Record<string, unknown>;
  if (typeof ctx.userId !== "string" || !ctx.userId) {
    throw new TenantAccessError("Tenant context has no user");
  }
  if (ctx.kind === "platform") return { kind: "platform", userId: ctx.userId };
  if (ctx.kind === "tenant") {
    if (typeof ctx.clinicId !== "string" || !CLINICS.some((c) => c.id === ctx.clinicId)) {
      throw new TenantAccessError("Tenant context names an unknown clinic");
    }
    return { kind: "tenant", clinicId: ctx.clinicId, userId: ctx.userId };
  }
  throw new TenantAccessError("Malformed tenant context");
}

/**
 * Resolve the effective clinic scope for a query.
 * Returns a clinicId to filter by, or null for "all clinics" (platform
 * context with no narrowing). A tenant context asking for any clinic but
 * its own is a forged/mismatched request and is rejected.
 */
export function resolveClinicScope(ctx: TenantContext, requestedClinicId?: string): string | null {
  const valid = assertTenantContext(ctx);
  if (valid.kind === "tenant") {
    if (requestedClinicId !== undefined && requestedClinicId !== valid.clinicId) {
      throw new TenantAccessError(
        `Tenant ${valid.clinicId} cannot access clinic ${requestedClinicId}`,
      );
    }
    return valid.clinicId;
  }
  if (requestedClinicId !== undefined && !CLINICS.some((c) => c.id === requestedClinicId)) {
    throw new TenantAccessError(`Unknown clinic: ${requestedClinicId}`);
  }
  return requestedClinicId ?? null;
}

/** Doctors visible in this context (optionally narrowed to one clinic). */
export function listDoctors(ctx: TenantContext, requestedClinicId?: string): Doctor[] {
  const scope = resolveClinicScope(ctx, requestedClinicId);
  return scope === null ? [...DOCTORS] : DOCTORS.filter((d) => d.clinicId === scope);
}

/**
 * Fetch one doctor through the tenant boundary. A doctor that belongs to
 * another tenant is rejected (TenantAccessError), not returned and not
 * silently hidden behind a widened query.
 */
export function getDoctorInScope(ctx: TenantContext, doctorId: string): Doctor | undefined {
  const scope = resolveClinicScope(ctx);
  const doctor = DOCTORS.find((d) => d.id === doctorId);
  if (!doctor) return undefined;
  if (scope !== null && doctor.clinicId !== scope) {
    throw new TenantAccessError(`Doctor ${doctorId} belongs to another tenant`);
  }
  return doctor;
}

/** Clinics visible in this context: tenant → only its own; platform → all. */
export function listClinics(ctx: TenantContext): Clinic[] {
  const scope = resolveClinicScope(ctx);
  return scope === null ? [...CLINICS] : CLINICS.filter((c) => c.id === scope);
}

/** Fetch one clinic through the tenant boundary (cross-tenant → rejected). */
export function getClinicInScope(ctx: TenantContext, clinicId: string): Clinic {
  const scope = resolveClinicScope(ctx, clinicId);
  const clinic = CLINICS.find((c) => c.id === clinicId);
  if (!clinic || (scope !== null && clinic.id !== scope)) {
    throw new TenantAccessError(`Clinic ${clinicId} is outside this tenant scope`);
  }
  return clinic;
}

/** Staff (doctor + secretary users) visible in this context. */
export function listStaff(ctx: TenantContext, requestedClinicId?: string): User[] {
  const scope = resolveClinicScope(ctx, requestedClinicId);
  const staff = USERS.filter((u) => u.role === "doctor" || u.role === "secretary");
  return scope === null ? staff : staff.filter((u) => u.clinicId === scope);
}
