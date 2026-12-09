import { NextResponse } from "next/server";
import { z } from "zod";
import { getDoctor } from "@/lib/seed";
import { notifyWaitlistOpened } from "@/lib/patient-seed";
import {
  dayAvailability,
  WaitlistError,
  waitlistStore,
  type WaitlistEntry,
  type WaitlistErrorCode,
} from "@/lib/waitlist";
import { addDays, dateKeyOf } from "@/lib/dates";

/**
 * Shared helpers for the Phase 10 waitlist API routes.
 *
 * The Zod schema lives here (not inside the route files) so the
 * validation is unit-testable without HTTP.
 */

export const waitlistBodySchema = z
  .object({
    doctorId: z.string().min(1).max(100),
    dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

export type WaitlistBody = z.infer<typeof waitlistBodySchema>;

/** Parse a waitlist join body; undefined when it fails validation. */
export function parseWaitlistBody(raw: unknown): WaitlistBody | undefined {
  const parsed = waitlistBodySchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

const WAITLIST_ERROR_STATUS: Record<WaitlistErrorCode, number> = {
  not_found: 404,
  doctor_inactive: 409,
  invalid_date: 400,
  date_in_past: 400,
  not_working_day: 400,
  slots_available: 409,
  already_waiting: 409,
  already_booked: 409,
  not_owner: 403,
};

/** Recognise a WaitlistError structurally (module-layer copies — see lib/seed.ts). */
export function waitlistErrorCode(error: unknown): WaitlistErrorCode | undefined {
  if (error instanceof WaitlistError) return error.code;
  if (error instanceof Error && error.name === "WaitlistError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in WAITLIST_ERROR_STATUS) return code as WaitlistErrorCode;
  }
  return undefined;
}

export function waitlistErrorResponse(error: unknown): NextResponse | undefined {
  const code = waitlistErrorCode(error);
  if (code) {
    return NextResponse.json({ error: code }, { status: WAITLIST_ERROR_STATUS[code] });
  }
  return undefined;
}

/** One waitlist entry for the patient's own list. */
export function presentWaitlistEntry(entry: WaitlistEntry): {
  id: string;
  doctorId: string;
  doctorName: { fa: string; en: string };
  dateKey: string;
  status: WaitlistEntry["status"];
  createdAt: number;
} {
  const doctor = getDoctor(entry.doctorId);
  return {
    id: entry.id,
    doctorId: entry.doctorId,
    doctorName: doctor?.name ?? { fa: "", en: "" },
    dateKey: entry.dateKey,
    status: entry.status,
    createdAt: entry.createdAt,
  };
}

/**
 * Tell every patient waiting for this doctor/day that a slot opened.
 * Only fires when the day actually has a free slot right now — the
 * notifier is cheap to call from every slot-freeing path (cancel,
 * reschedule, schedule change) because the no-free-slot case is a
 * no-op. Returns the entries that were notified.
 *
 * A notified patient who then books the day resolves their entry
 * (see the appointments create route); the others stay notified and
 * can still race for the slot — first come, first served.
 */
export function notifyWaitlistSlotOpened(doctorId: string, dateKey: string, now: Date = new Date()): WaitlistEntry[] {
  const availability = dayAvailability(doctorId, dateKey, now);
  if (!availability || availability.free === 0) return [];
  const waiting = waitlistStore.listWaiting(doctorId, dateKey);
  if (waiting.length === 0) return [];
  const notified = waitlistStore.markNotified(waiting, now);
  for (const entry of notified) {
    notifyWaitlistOpened(entry.patientId, doctorId, dateKey);
  }
  return notified;
}

/**
 * After a doctor's working hours change, new slots can appear on
 * many future days. Check the next 14 days for waiting patients
 * whose day now has a free slot and notify them.
 */
export function notifyWaitlistForDoctor(doctorId: string, now: Date = new Date()): WaitlistEntry[] {
  const notified: WaitlistEntry[] = [];
  for (let offset = 0; offset < 14; offset++) {
    const day = addDays(now, offset);
    notified.push(...notifyWaitlistSlotOpened(doctorId, dateKeyOf(day), now));
  }
  return notified;
}
