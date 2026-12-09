import { NextResponse } from "next/server";
import { z } from "zod";
import { appointmentStore, type Appointment } from "@/lib/booking";
import { VISIT_APPOINTMENT_ID } from "@/lib/patient";
import { notifyAppointmentEvent } from "@/lib/patient-seed";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import { bookingErrorResponse, requirePatient } from "@/server/booking-api";
import {
  flushDbWritesStrict,
  isSlotTakenPersistError,
  refreshAppointmentsForDoctorDay,
  refreshAppointmentsForPatient,
} from "@/server/db-sync";
import { waitlistStore } from "@/lib/waitlist";
import { effectiveRoomWindow } from "@/lib/visit";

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
    // Phase 7 room: the window the room page reports for this
    // appointment (an in-progress room stays open past the slot end),
    // so the patient list hides the join link for a closed room
    // instead of leading to the closed page. In-person visits have no
    // room, so they carry no window.
    roomWindow: appointment.visitType === "online" ? effectiveRoomWindow(appointment) : undefined,
  };
}

export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  // Read-through: this instance's cache may predate bookings made on
  // another instance — refresh the patient's rows from Neon first, so
  // the list (and the dashboard count built on it) is never a stale
  // snapshot of one process's memory.
  await refreshAppointmentsForPatient(auth.user.id);
  // The demo visit seed is a room fixture, not a booking the patient
  // made: it never appears in the patient's list (either filter), so
  // it cannot sit under "Past" with a future slot. The room itself
  // still works via its direct URL — the room routes read the store,
  // not this list.
  const mine = appointmentStore.listForPatient(auth.user.id).filter((a) => a.id !== VISIT_APPOINTMENT_ID);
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
  // Read-through: this instance's cache may predate a booking made
  // on another instance — refresh the doctor/day from Neon before
  // the overlap check, so a stale cache cannot hand out a slot that
  // is already taken there.
  await refreshAppointmentsForDoctorDay(parsed.data.doctorId, parsed.data.date);
  try {
    const appointment = appointmentStore.book({
      patientId: auth.user.id,
      doctorId: parsed.data.doctorId,
      dateKey: parsed.data.date,
      time: parsed.data.time,
      visitType: parsed.data.visitType,
    });
    // Durability: a 201 means the booking is durable in Neon, not just
    // in this instance's memory — the write-through must have landed
    // before the client is told the slot is theirs (a fire-and-forget
    // flush lost a real Dec 9 booking on instance churn). A persist
    // failure is a visible error, never a success.
    try {
      await flushDbWritesStrict();
    } catch (error) {
      // The booking never landed: drop the phantom row from this
      // instance's memory so it stops serving a booking that does not
      // exist — and when Neon rejected the write because the slot is
      // already taken there, say so cleanly (409 slot_taken, the same
      // answer as the in-memory overlap check) instead of a raw 500.
      appointmentStore.drop(appointment.id);
      if (isSlotTakenPersistError(error)) {
        return NextResponse.json({ error: "slot_taken" }, { status: 409 });
      }
      console.error("[medora] appointment persist failed:", error);
      return NextResponse.json({ error: "persist_failed" }, { status: 500 });
    }
    // Only once durability is confirmed: the patient's live feed
    // learns about the booking (persisted notification + SSE push),
    // and a waitlist entry for this doctor/day resolves. Both used to
    // run before the flush, so a failed booking left a notification
    // and a resolved entry for an appointment that never existed.
    notifyAppointmentEvent("appointment_booked", appointment);
    // Phase 10: booking the day they queued for resolves the waitlist entry.
    waitlistStore.markBooked(auth.user.id, appointment.doctorId, appointment.dateKey);
    return NextResponse.json({ appointment: present(appointment) }, { status: 201 });
  } catch (error) {
    const response = bookingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
