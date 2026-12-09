import { appointmentStore, getAvailabilityByDay } from "./booking";
import { clinicWeekday, dateKeyOf, parseDateKey, slotDateTime } from "./dates";
import { getDoctor } from "./seed";

/**
 * Waitlist (Phase 10) — when a doctor's day is fully booked, a
 * patient can queue for that doctor/day instead of giving up. When a
 * slot opens (a cancellation, a reschedule, or new working hours),
 * every waiting patient is notified through the existing
 * notification/SSE system and can book the freed slot.
 *
 * Rules, enforced here in one place:
 *  - one entry per patient per doctor per day (a second join is a
 *    no-op conflict, never a duplicate row);
 *  - the day must be a working day, in the future, and FULL at join
 *    time (free slots exist → book one instead, the API says so);
 *  - a patient who already holds a booking with that doctor that day
 *    cannot join — they already have the slot they want;
 *  - leaving is always allowed while waiting or notified;
 *  - booking any appointment with that doctor on that day marks the
 *    entry booked, so the queue stays truthful.
 */

export type WaitlistStatus = "waiting" | "notified" | "booked" | "cancelled";

export interface WaitlistEntry {
  id: string;
  doctorId: string;
  dateKey: string;
  patientId: string;
  status: WaitlistStatus;
  createdAt: number;
  notifiedAt?: number;
}

export type WaitlistErrorCode =
  | "not_found"
  | "doctor_inactive"
  | "invalid_date"
  | "date_in_past"
  | "not_working_day"
  | "slots_available"
  | "already_waiting"
  | "already_booked"
  | "not_owner";

export class WaitlistError extends Error {
  readonly code: WaitlistErrorCode;

  constructor(code: WaitlistErrorCode, message: string) {
    super(message);
    this.name = "WaitlistError";
    this.code = code;
  }
}

export interface DayAvailability {
  total: number;
  free: number;
  /** At least one slot of the day is still in the future. */
  hasFutureSlot: boolean;
}

/**
 * Free/total counts for one doctor/day, from the same engine the
 * calendar uses — the waitlist and the booking UI can never disagree
 * about whether a day is full.
 */
export function dayAvailability(doctorId: string, dateKey: string, now: Date = new Date()): DayAvailability | undefined {
  const doctor = getDoctor(doctorId);
  const day = parseDateKey(dateKey);
  if (!doctor || !day) return undefined;
  const [row] = getAvailabilityByDay(doctor, appointmentStore.all(), day, 1, now);
  const schedule = doctor.weeklySchedule.find((s) => s.weekday === clinicWeekday(day));
  const slots = schedule?.slots ?? [];
  const hasFutureSlot = slots.some((t) => slotDateTime(day, t).getTime() > now.getTime());
  return { total: row?.total ?? 0, free: row?.free ?? 0, hasFutureSlot };
}

export interface JoinWaitlistInput {
  doctorId: string;
  dateKey: string;
  patientId: string;
}

/**
 * Does this patient already hold a booked (or checked-in) appointment
 * with this doctor on this day? The booking calendar asks this
 * BEFORE rendering the join button, so a patient who already has the
 * day never gets a clickable button that can only fail (the live
 * Dec 9 case: the join was rejected with `already_booked`, but the
 * button stayed enabled and the small red line below it read like a
 * static calendar note, not feedback for the click).
 */
export function hasBookingForDay(patientId: string, doctorId: string, dateKey: string): boolean {
  return appointmentStore
    .all()
    .some(
      (a) =>
        a.patientId === patientId &&
        a.doctorId === doctorId &&
        a.dateKey === dateKey &&
        (a.status === "booked" || a.status === "checked_in"),
    );
}

/** Is this patient already waiting (or notified) for this doctor/day? (shared store — the slots route's pre-check.) */
export function isWaitingForDay(patientId: string, doctorId: string, dateKey: string): boolean {
  return waitlistStore.isWaiting(patientId, doctorId, dateKey);
}

let waitlistCounter = 0;

export class WaitlistStore {
  private entries: WaitlistEntry[] = [];
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration seam (Neon rows back into the cache). */
  restore(entry: WaitlistEntry): void {
    if (this.entries.some((e) => e.id === entry.id)) return;
    this.entries.push({ ...entry });
  }

  all(): WaitlistEntry[] {
    return [...this.entries];
  }

  getById(id: string): WaitlistEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  /** Active entries for one patient, newest first. */
  listForPatient(patientId: string): WaitlistEntry[] {
    return this.entries
      .filter((e) => e.patientId === patientId && (e.status === "waiting" || e.status === "notified"))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Entries still waiting to be told about an opening. */
  listWaiting(doctorId: string, dateKey: string): WaitlistEntry[] {
    return this.entries
      .filter((e) => e.doctorId === doctorId && e.dateKey === dateKey && e.status === "waiting")
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Is this patient already waiting (or notified) for this doctor/day? */
  isWaiting(patientId: string, doctorId: string, dateKey: string): boolean {
    return this.entries.some(
      (e) =>
        e.patientId === patientId &&
        e.doctorId === doctorId &&
        e.dateKey === dateKey &&
        (e.status === "waiting" || e.status === "notified"),
    );
  }

  join(input: JoinWaitlistInput, now: Date = new Date()): WaitlistEntry {
    const doctor = getDoctor(input.doctorId);
    if (!doctor) throw new WaitlistError("not_found", `Unknown doctor: ${input.doctorId}`);
    if (doctor.active === false) throw new WaitlistError("doctor_inactive", `Doctor ${input.doctorId} is inactive`);
    const day = parseDateKey(input.dateKey);
    if (!day) throw new WaitlistError("invalid_date", `Invalid date: ${input.dateKey}`);
    if (input.dateKey < dateKeyOf(now)) {
      throw new WaitlistError("date_in_past", `Date ${input.dateKey} is in the past`);
    }
    const availability = dayAvailability(input.doctorId, input.dateKey, now);
    if (!availability || availability.total === 0) {
      throw new WaitlistError("not_working_day", `Doctor ${input.doctorId} does not work on ${input.dateKey}`);
    }
    if (this.isWaiting(input.patientId, input.doctorId, input.dateKey)) {
      throw new WaitlistError("already_waiting", `Patient already waits for ${input.doctorId} on ${input.dateKey}`);
    }
    if (hasBookingForDay(input.patientId, input.doctorId, input.dateKey)) {
      throw new WaitlistError("already_booked", `Patient already holds a booking with ${input.doctorId} on ${input.dateKey}`);
    }
    if (availability.free > 0) {
      throw new WaitlistError("slots_available", `Day ${input.dateKey} still has free slots — book one instead`);
    }
    if (!availability.hasFutureSlot) {
      throw new WaitlistError("date_in_past", `All slots on ${input.dateKey} are already past`);
    }
    waitlistCounter += 1;
    const entry: WaitlistEntry = {
      id: `wl-${now.getTime()}-${waitlistCounter}`,
      doctorId: input.doctorId,
      dateKey: input.dateKey,
      patientId: input.patientId,
      status: "waiting",
      createdAt: now.getTime(),
    };
    this.entries.push(entry);
    this.changed();
    return entry;
  }

  /** Leave the queue (waiting or notified only). */
  leave(id: string, patientId: string): WaitlistEntry {
    const entry = this.getById(id);
    if (!entry) throw new WaitlistError("not_found", `Unknown waitlist entry: ${id}`);
    if (entry.patientId !== patientId) throw new WaitlistError("not_owner", `Entry ${id} belongs to another patient`);
    if (entry.status !== "waiting" && entry.status !== "notified") {
      throw new WaitlistError("not_found", `Entry ${id} is already ${entry.status}`);
    }
    entry.status = "cancelled";
    this.changed();
    return entry;
  }

  /** Mark entries notified (the caller sends the notifications). */
  markNotified(entries: WaitlistEntry[], now: Date = new Date()): WaitlistEntry[] {
    const updated: WaitlistEntry[] = [];
    for (const entry of entries) {
      if (entry.status !== "waiting") continue;
      entry.status = "notified";
      entry.notifiedAt = now.getTime();
      updated.push(entry);
    }
    if (updated.length > 0) this.changed();
    return updated;
  }

  /** A booking with this doctor/day resolves the entry. */
  markBooked(patientId: string, doctorId: string, dateKey: string): WaitlistEntry | undefined {
    const entry = this.entries.find(
      (e) =>
        e.patientId === patientId && e.doctorId === doctorId && e.dateKey === dateKey && (e.status === "waiting" || e.status === "notified"),
    );
    if (!entry) return undefined;
    entry.status = "booked";
    this.changed();
    return entry;
  }
}

/*
 * Process-wide singleton, pinned to `globalThis` so the RSC and
 * route-handler module layers share one instance (see lib/seed.ts).
 */
const waitlistGlobal = globalThis as unknown as { __medoraWaitlist?: WaitlistStore };
export const waitlistStore: WaitlistStore = (waitlistGlobal.__medoraWaitlist ??= new WaitlistStore());
