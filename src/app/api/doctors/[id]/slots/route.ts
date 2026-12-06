import { NextResponse } from "next/server";
import { appointmentStore, getDaySlots } from "@/lib/booking";
import { parseDateKey } from "@/lib/dates";
import { getDoctor } from "@/lib/seed";

/**
 * GET /api/doctors/:id/slots?date=YYYY-MM-DD
 * Every working-hours slot of that day with its availability flag
 * (past and already-booked slots are present but `available: false`,
 * so the picker can render them disabled instead of hiding them).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doctor = getDoctor(id);
  // Deactivated doctors (Phase 5) are gone from the public surface.
  if (!doctor || doctor.active === false) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const dateParam = new URL(req.url).searchParams.get("date") ?? "";
  const day = parseDateKey(dateParam);
  if (!day) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const slots = getDaySlots(doctor, day, appointmentStore.all(), new Date());
  return NextResponse.json({ doctorId: doctor.id, date: dateParam, slots });
}
