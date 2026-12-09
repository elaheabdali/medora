import { NextResponse } from "next/server";
import { z } from "zod";
import { appointmentStore } from "@/lib/booking";
import { notifyAppointmentEvent } from "@/lib/patient-seed";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import { bookingErrorResponse, requirePatient } from "@/server/booking-api";
import { flushDbWritesStrict } from "@/server/db-sync";
import { notifyWaitlistSlotOpened } from "@/server/waitlist-api";

/**
 * POST /api/appointments/:id/reschedule  { date, time, visitType? }
 * Moves the signed-in patient's own appointment. The engine claims the
 * new slot under the full overlap rules before freeing the old one, so a
 * rejected move (e.g. slot_taken) leaves the original booking intact.
 */

const bodySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    visitType: z.enum(["in-person", "online"]).optional(),
  })
  .strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    // The old slot is freed by the move — capture its day first, the
    // reschedule returns the updated appointment.
    const oldDateKey = appointmentStore.getById(id)?.dateKey;
    const appointment = appointmentStore.reschedule(id, auth.user.id, {
      dateKey: parsed.data.date,
      time: parsed.data.time,
      visitType: parsed.data.visitType,
    });
    notifyAppointmentEvent("appointment_rescheduled", appointment);
    // Phase 10: the freed slot may be what a waitlisted patient queued for.
    if (oldDateKey && oldDateKey !== appointment.dateKey) {
      notifyWaitlistSlotOpened(appointment.doctorId, oldDateKey);
    }
    // Durability: the move must be durable in Neon before the client is
    // told it succeeded — see the create route.
    try {
      await flushDbWritesStrict();
    } catch (error) {
      console.error("[medora] reschedule persist failed:", error);
      return NextResponse.json({ error: "persist_failed" }, { status: 500 });
    }
    const doctor = getDoctor(appointment.doctorId);
    return NextResponse.json({
      appointment: {
        id: appointment.id,
        doctorId: appointment.doctorId,
        clinicId: appointment.clinicId,
        date: appointment.dateKey,
        time: appointment.time,
        visitType: appointment.visitType,
        status: appointment.status,
        doctorName: doctor?.name ?? { fa: "", en: "" },
        specialty: doctor ? getSpecialty(doctor.specialtyId).name : { fa: "", en: "" },
        clinicName: doctor ? getClinic(doctor.clinicId).name : { fa: "", en: "" },
      },
    });
  } catch (error) {
    const response = bookingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
