import { NextResponse } from "next/server";
import { requirePatient } from "@/server/booking-api";
import { checkRateLimit, clientIp, RATE_LIMITS, rateLimitedResponse } from "@/server/rate-limit";
import { parseWaitlistBody, presentWaitlistEntry, waitlistErrorResponse } from "@/server/waitlist-api";
import { waitlistStore } from "@/lib/waitlist";

/**
 * Waitlist.
 * GET  — the signed-in patient's active (waiting / notified) entries.
 * POST — patient-only, rate-limited: join the queue for a doctor/day
 *        that is fully booked (rules live in lib/waitlist.ts).
 */
export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  return NextResponse.json({ entries: waitlistStore.listForPatient(auth.user.id).map(presentWaitlistEntry) });
}

export async function POST(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const limit = checkRateLimit("waitlist", `${clientIp(req)}:${auth.user.id}`, RATE_LIMITS.waitlist);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = parseWaitlistBody(await req.json().catch(() => null));
  if (!parsed) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const entry = waitlistStore.join(
      { doctorId: parsed.doctorId, dateKey: parsed.dateKey, patientId: auth.user.id },
      new Date(),
    );
    return NextResponse.json({ entry: presentWaitlistEntry(entry) }, { status: 201 });
  } catch (error) {
    const response = waitlistErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
