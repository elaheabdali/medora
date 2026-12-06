import { NextResponse } from "next/server";
import { appointmentStore } from "@/lib/booking";
import { notifyAppointmentEvent } from "@/lib/patient-seed";
import { bookingErrorResponse, requirePatient } from "@/server/booking-api";

/**
 * POST /api/appointments/:id/cancel
 * Cancels the signed-in patient's own appointment; the slot is freed
 * immediately (the engine enforces ownership and the not-in-the-past
 * rule, and answers with stable error codes).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const appointment = appointmentStore.cancel(id, auth.user.id);
    notifyAppointmentEvent("appointment_cancelled", appointment);
    return NextResponse.json({ ok: true, id: appointment.id, status: appointment.status });
  } catch (error) {
    const response = bookingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
