import { NextResponse } from "next/server";
import { z } from "zod";
import { appointmentStore, type Appointment } from "@/lib/booking";
import { notifyAppointmentEvent } from "@/lib/patient-seed";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import { bookingErrorResponse, requirePatient } from "@/server/booking-api";
import { flushDbWritesStrict } from "@/server/db-sync";
import { waitlistStore } from "@/lib/waitlist";

/**
 * Patient appointments API.
 * GET  — list the signed-in patient's own appointments (tenant data of
 *        other patients is never reachable: the list is filtered by the
 *        session's user id, not by any client-supplied id).
 * POST — book a slot through the booking engine (single write path).
 */

function present(appointment: Appointment) {
  const doctor = getDoctor(appointment.doctorId);
  const clinic = doctor ? getClinic(doctor.clinicId) : undefined;
  return {
    id: appointment.id,
    doctorId: appointment.doctorId,
    clinicId: appointment.clinicId,
    date: appointment.dateKey,
    time: appointment.time,
    visitType: appointment.visitType,
    status: appointment.status,
    // Phase 6: the snapshotted visit fee and its payment state.
    feeToman: appointment.feeToman,
    paymentStatus: appointment.paymentStatus,
    doctorName: doctor?.name ?? { fa: "", en: "" },
    specialty: doctor ? getSpecialty(doctor.specialtyId).name : { fa: "", en: "" },
    clinicName: clinic?.name ?? { fa: "", en: "" },
  };
}

export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const mine = appointmentStore.listForPatient(auth.user.id);
  return NextResponse.json({ appointments: mine.map(present) });
}

const createSchema = z
  .object({
    doctorId: z.string().min(1).max(128),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    visitType: z.enum(["in-person", "online"]),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const appointment = appointmentStore.book({
      patientId: auth.user.id,
      doctorId: parsed.data.doctorId,
      dateKey: parsed.data.date,
      time: parsed.data.time,
      visitType: parsed.data.visitType,
    });
    // Phase 4: the patient's live feed learns about the booking (persisted
    // notification + SSE push) only after the engine has committed it.
    notifyAppointmentEvent("appointment_booked", appointment);
    // Phase 10: booking the day they queued for resolves the waitlist entry.
    waitlistStore.markBooked(auth.user.id, appointment.doctorId, appointment.dateKey);
    // Durability: a 201 means the booking is durable in Neon, not just
    // in this instance's memory — the write-through must have landed
    // before the client is told the slot is theirs (a fire-and-forget
    // flush lost a real Dec 9 booking on instance churn). A persist
    // failure is a visible 500, never a success.
    try {
      await flushDbWritesStrict();
    } catch (error) {
      console.error("[medora] appointment persist failed:", error);
      return NextResponse.json({ error: "persist_failed" }, { status: 500 });
    }
    return NextResponse.json({ appointment: present(appointment) }, { status: 201 });
  } catch (error) {
    const response = bookingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
