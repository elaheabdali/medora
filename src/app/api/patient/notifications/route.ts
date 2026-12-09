import { NextResponse } from "next/server";
import { z } from "zod";
import { notificationStore } from "@/lib/patient";
import { ensurePatientSeed, ensureUpcomingReminder } from "@/lib/patient-seed";
import { requirePatient } from "@/server/booking-api";
import { refreshNotificationsForPatient } from "@/server/db-sync";

/**
 * Patient notifications API — the persisted feed behind the SSE stream.
 * GET  — the signed-in patient's notifications + unread count. Opening
 *        the feed also delivers the (deduplicated) reminder for the
 *        next upcoming appointment.
 * POST — mark read: { id } for one notification, {} for all of them.
 */

export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  // Read-through: this instance's cache may predate a reminder
  // another instance already persisted — refresh the patient's rows
  // from Neon first, so the reminder check sees it and never mints
  // a second copy of the same reminder.
  await refreshNotificationsForPatient(auth.user.id);
  ensureUpcomingReminder(auth.user.id);
  return NextResponse.json({
    notifications: notificationStore.listForPatient(auth.user.id),
    unread: notificationStore.countUnread(auth.user.id),
  });
}

const readSchema = z.object({ id: z.string().min(1).max(128).optional() }).strict();

export async function POST(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const parsed = readSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const changed = notificationStore.markRead(auth.user.id, parsed.data.id);
  return NextResponse.json({ ok: true, changed, unread: notificationStore.countUnread(auth.user.id) });
}
