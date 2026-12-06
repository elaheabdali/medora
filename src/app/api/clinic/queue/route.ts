import { NextResponse } from "next/server";
import { dateKeyOf, parseDateKey } from "@/lib/dates";
import { clinicQueue, requireSecretaryClinicId } from "@/lib/staff";
import { presentStaffAppointment, requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * GET /api/clinic/queue?date=YYYY-MM-DD (default: today)
 * One day's reception queue for the secretary's OWN clinic only — the
 * clinic comes from the secretary's record, never from the request, so
 * a foreign clinic's queue is unreachable through this route.
 */
export async function GET(req: Request) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  try {
    const clinicId = requireSecretaryClinicId(auth.user);
    const dateParam = new URL(req.url).searchParams.get("date");
    const dateKey = dateParam ?? dateKeyOf(new Date());
    if (!parseDateKey(dateKey)) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    const appointments = clinicQueue(clinicId, dateKey);
    return NextResponse.json({ date: dateKey, appointments: appointments.map(presentStaffAppointment) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
