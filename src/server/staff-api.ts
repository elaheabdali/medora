import { NextResponse } from "next/server";
import type { Appointment } from "@/lib/booking";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import { StaffError } from "@/lib/staff";
import { TenantAccessError } from "@/lib/tenant";
import { findUserById, type Role, type User } from "@/lib/users";
import { getSession } from "./auth";
import { billingErrorResponse } from "./billing-api";
import { bookingErrorResponse } from "./booking-api";

/** Appointment shape for staff panels: names resolved, ids kept. */
export function presentStaffAppointment(appointment: Appointment) {
  const doctor = getDoctor(appointment.doctorId);
  const patient = findUserById(appointment.patientId);
  return {
    id: appointment.id,
    patientId: appointment.patientId,
    patientName: patient?.name ?? { fa: appointment.patientId, en: appointment.patientId },
    doctorId: appointment.doctorId,
    doctorName: doctor?.name ?? { fa: "", en: "" },
    specialty: doctor ? getSpecialty(doctor.specialtyId).name : { fa: "", en: "" },
    clinicId: appointment.clinicId,
    clinicName: doctor ? getClinic(doctor.clinicId).name : { fa: "", en: "" },
    date: appointment.dateKey,
    time: appointment.time,
    visitType: appointment.visitType,
    status: appointment.status,
  };
}

/**
 * Shared helpers for the Phase 5 staff API routes (doctor + clinic
 * panels): session + role checks, and the error → HTTP status mapping.
 *
 * Identity always comes from the verified session and is re-derived
 * from the user record — a doctorId/clinicId sent by the client is
 * never trusted; routes either ignore it or reject a mismatch.
 */

const STAFF_ERROR_STATUS: Record<string, number> = {
  invalid_input: 400,
  invalid_schedule: 400,
  invalid_weekday: 400,
  invalid_hours: 400,
  invalid_slot_minutes: 400,
  not_found: 404,
  forbidden: 403,
};

/**
 * Map any Phase 5 domain error to a response; undefined = not ours.
 * Like bookingErrorResponse, the tenant/staff checks are structural as
 * well as instanceof-based: the stores and directory are globalThis-
 * pinned and may belong to another module layer with distinct class
 * copies (see lib/seed.ts).
 */
export function staffErrorResponse(error: unknown): NextResponse | undefined {
  const booking = bookingErrorResponse(error);
  if (booking) return booking;
  // Phase 6: the subscription layer's BillingError (plan_doctor_cap,
  // subscription_inactive) is thrown from addClinicDoctor.
  const billing = billingErrorResponse(error);
  if (billing) return billing;
  if (error instanceof TenantAccessError || (error instanceof Error && error.name === "TenantAccessError")) {
    return NextResponse.json({ error: "tenant_access_denied" }, { status: 403 });
  }
  if (error instanceof StaffError) {
    return NextResponse.json({ error: error.code }, { status: STAFF_ERROR_STATUS[error.code] ?? 400 });
  }
  if (error instanceof Error && error.name === "StaffError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in STAFF_ERROR_STATUS) {
      return NextResponse.json({ error: code }, { status: STAFF_ERROR_STATUS[code] });
    }
  }
  return undefined;
}

/** The signed-in user with exactly this role, or an error response. */
export async function requireRoleUser(
  role: Role,
): Promise<{ user: User } | { response: NextResponse }> {
  const session = await getSession();
  if (!session) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const user = findUserById(session.userId);
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (user.role !== role) {
    return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { user };
}
