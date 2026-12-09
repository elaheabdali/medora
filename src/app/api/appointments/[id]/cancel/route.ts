import { NextResponse } from "next/server";
import { appointmentStore } from "@/lib/booking";
import { notifyAppointmentEvent } from "@/lib/patient-seed";
import { bookingErrorResponse, requirePatient } from "@/server/booking-api";
import { flushDbWritesStrict } from "@/server/db-sync";
import { refundIfPaid } from "@/server/payments-service";
import { notifyWaitlistSlotOpened } from "@/server/waitlist-api";

/**
 * POST /api/appointments/:id/cancel
 * Cancels the signed-in patient's own appointment; the slot is freed
 * immediately (the engine enforces ownership and the not-in-the-past
 * rule, and answers with stable error codes). Phase 6: when the
 * cancelled appointment was PAID, its visit fee is refunded in the
 * same request — the payment state flips to `refunded` and an
 * append-only ledger entry records the refund (see payments-service).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const appointment = appointmentStore.cancel(id, auth.user.id);
    notifyAppointmentEvent("appointment_cancelled", appointment);
    const refund = refundIfPaid(appointment);
    // Phase 10: the freed slot may be what a waitlisted patient queued for.
    notifyWaitlistSlotOpened(appointment.doctorId, appointment.dateKey);
    // Durability: the cancellation (and any refund) must be durable in
    // Neon before the client is told it succeeded — see the create
    // route: a fire-and-forget write can vanish on instance churn.
    try {
      await flushDbWritesStrict();
    } catch (error) {
      console.error("[medora] cancel persist failed:", error);
      return NextResponse.json({ error: "persist_failed" }, { status: 500 });
    }
    return NextResponse.json({
      ok: true,
      id: appointment.id,
      status: appointment.status,
      paymentStatus: appointment.paymentStatus,
      refunded: Boolean(refund),
    });
  } catch (error) {
    const response = bookingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
