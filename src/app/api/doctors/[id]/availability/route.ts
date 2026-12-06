import { NextResponse } from "next/server";
import { appointmentStore, getAvailabilityByDay } from "@/lib/booking";
import { dateKeyOf, parseDateKey } from "@/lib/dates";
import { getDoctor } from "@/lib/seed";

/**
 * GET /api/doctors/:id/availability?from=YYYY-MM-DD&days=42
 * Per-day free/total slot counts for working days in the range — the
 * booking calendar's availability indicators. Non-working days are
 * omitted; a missing date key means "doctor does not work that day".
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doctor = getDoctor(id);
  // Deactivated doctors (Phase 5) are gone from the public surface.
  if (!doctor || doctor.active === false) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const search = new URL(req.url).searchParams;
  const fromParam = search.get("from");
  const from = fromParam ? parseDateKey(fromParam) : new Date();
  if (!from) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const daysRaw = Number(search.get("days") ?? 42);
  const days = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 62 ? daysRaw : 42;

  const now = new Date();
  const result = getAvailabilityByDay(doctor, appointmentStore.all(), from, days, now);
  return NextResponse.json({ doctorId: doctor.id, from: dateKeyOf(from), days: result });
}
