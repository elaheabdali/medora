import { NextResponse } from "next/server";
import { z } from "zod";
import { requireDoctorProfile, updateOwnSchedule } from "@/lib/staff";
import { presentStaffAppointment, requireRoleUser, staffErrorResponse } from "@/server/staff-api";
import { notifyWaitlistForDoctor } from "@/server/waitlist-api";

/**
 * Doctor working hours.
 * GET — the signed-in doctor's current weekly schedule.
 * PUT — replace it. The doctor is derived from the session: a
 *       `doctorId` in the body naming anyone else is rejected (403),
 *       never honoured. The response lists future bookings whose slots
 *       the new schedule no longer offers (`affectedBookings`) — they
 *       are surfaced, never deleted or moved.
 */

export async function GET() {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  try {
    const doctor = requireDoctorProfile(auth.user);
    return NextResponse.json({ schedule: doctor.weeklySchedule });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

const daySchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    // Phase 8: the store already rejects slot lengths outside the
    // 10–120 min choices; enforce the same bound at the schema edge.
    slotMinutes: z.number().int().min(10).max(120),
  })
  .strict();

const putSchema = z
  .object({
    doctorId: z.string().optional(),
    days: z.array(daySchema).length(7),
  })
  .strict();

export async function PUT(req: Request) {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const doctor = requireDoctorProfile(auth.user);
    if (parsed.data.doctorId !== undefined && parsed.data.doctorId !== doctor.id) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const result = updateOwnSchedule(auth.user, parsed.data.days);
    // Phase 10: new working hours can open slots waitlisted patients queued for.
    notifyWaitlistForDoctor(doctor.id);
    return NextResponse.json({
      schedule: result.schedule,
      affectedBookings: result.affectedBookings.map(presentStaffAppointment),
    });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
