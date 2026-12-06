import { NextResponse } from "next/server";
import { doctorQueue, requireDoctorProfile } from "@/lib/staff";
import { presentStaffAppointment, requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * GET /api/doctor/queue
 * The signed-in doctor's own appointments only: today, upcoming and
 * history. The doctor is derived from the session — there is no
 * doctor-id input, so another doctor's queue is unreachable here.
 */
export async function GET() {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  try {
    const doctor = requireDoctorProfile(auth.user);
    const queue = doctorQueue(doctor.id);
    return NextResponse.json({
      today: queue.today.map(presentStaffAppointment),
      upcoming: queue.upcoming.map(presentStaffAppointment),
      history: queue.history.map(presentStaffAppointment),
    });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
