import { NextResponse } from "next/server";
import { getSession } from "@/server/auth";
import { findUserById } from "@/lib/users";
import { analyticsClinicId, presentClinicAnalytics } from "@/server/analytics-api";

/**
 * GET /api/clinic/analytics?days=7|30|90[&clinicId=...]
 * Clinic analytics for the secretary's OWN clinic (from their
 * record, never from the request); a platform admin names the clinic
 * explicitly via ?clinicId=. All numbers come from real appointments,
 * the payment ledger and the working-hour schedules.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const user = findUserById(session.userId);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const requestedClinicId = new URL(req.url).searchParams.get("clinicId");
  const daysParam = new URL(req.url).searchParams.get("days");
  const resolved = analyticsClinicId(user, requestedClinicId);
  if (typeof resolved === "object") {
    const status = resolved.error === "forbidden" ? 403 : 400;
    return NextResponse.json({ error: resolved.error }, { status });
  }
  return NextResponse.json({ analytics: presentClinicAnalytics(resolved, daysParam) });
}
