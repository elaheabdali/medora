import { NextResponse } from "next/server";
import { appointmentStore, getDaySlots } from "@/lib/booking";
import { parseDateKey } from "@/lib/dates";
import { getDoctor } from "@/lib/seed";
import { dayAvailability, hasBookingForDay, isWaitingForDay } from "@/lib/waitlist";
import { getSession } from "@/server/auth";
import { refreshAppointmentsForDoctorDay } from "@/server/db-sync";

/**
 * GET /api/doctors/:id/slots?date=YYYY-MM-DD
 * Every working-hours slot of that day with its availability flag
 * (past and already-booked slots are present but `available: false`,
 * so the picker can render them disabled instead of hiding them).
 *
 * For a signed-in patient the response also says whether they
 * already hold a booking that day (`hasBooking`) or are already
 * waiting for it (`alreadyWaiting`) — the booking calendar disables
 * the waitlist button with the reason instead of offering a join
 * that can only fail (see lib/waitlist.ts). Anonymous callers get
 * both flags as false.
 *
 * `hasFutureSlot` says whether the day still has a slot in the
 * future: a day whose slots are all past reports free 0 with zero
 * bookings, and the calendar must show it as over — not "fully
 * booked" with a waitlist button whose only possible answer is the
 * `date_in_past` rejection.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doctor = getDoctor(id);
  // Deactivated doctors (Phase 5) are gone from the public surface.
  if (!doctor || doctor.active === false) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const dateParam = new URL(req.url).searchParams.get("date") ?? "";
  const day = parseDateKey(dateParam);
  if (!day) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  // Read-through: this instance's cache may predate a booking made on
  // another instance — refresh the doctor/day from Neon first, so a
  // slot booked elsewhere never reads as free here (the live Dec 15
  // case: the calendar showed 09:00 free after the booking had
  // persisted, because the serving instance had booted before it).
  await refreshAppointmentsForDoctorDay(id, dateParam);
  const slots = getDaySlots(doctor, day, appointmentStore.all(), new Date());
  const session = await getSession();
  const userId = session?.userId;
  return NextResponse.json({
    doctorId: doctor.id,
    date: dateParam,
    slots,
    hasFutureSlot: dayAvailability(doctor.id, dateParam)?.hasFutureSlot ?? false,
    hasBooking: userId ? hasBookingForDay(userId, doctor.id, dateParam) : false,
    alreadyWaiting: userId ? isWaitingForDay(userId, doctor.id, dateParam) : false,
  });
}
