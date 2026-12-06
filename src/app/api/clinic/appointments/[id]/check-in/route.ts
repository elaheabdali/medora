import { NextResponse } from "next/server";
import { checkInForClinic } from "@/lib/staff";
import { presentStaffAppointment, requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * POST /api/clinic/appointments/:id/check-in
 * Reception check-in for the secretary's own clinic: booked →
 * checked_in, and the patient is notified. A foreign clinic's
 * appointment is rejected (403 tenant_access_denied) with zero effect;
 * a repeat check-in is 409 (already_checked_in). Once checked in, the
 * patient can no longer cancel the appointment (the booking engine
 * answers already_checked_in there too).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const appointment = checkInForClinic(auth.user, id);
    return NextResponse.json({ appointment: presentStaffAppointment(appointment) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
