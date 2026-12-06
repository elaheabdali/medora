import type { DaySchedule } from "./types";

/**
 * Working-hours derivation (shared by the seed, the booking engine and
 * the Phase 5 schedule editor).
 *
 * A day's slot start times are ALWAYS derived from its working-hours
 * block (start, end, slotMinutes) — never hand-listed — so the seed,
 * discovery, the booking engine and the doctor's schedule form can never
 * disagree about what a slot is.
 */

export const SLOT_MINUTE_CHOICES = [10, 15, 20, 30, 45, 60] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isHhmm(value: string): boolean {
  return HHMM.test(value);
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Slot start times for a working block: start, start+slot, … < end. */
export function deriveSlots(start: string, end: string, slotMinutes: number): string[] {
  const slots: string[] = [];
  for (let t = toMinutes(start); t + slotMinutes <= toMinutes(end); t += slotMinutes) {
    const h = String(Math.floor(t / 60)).padStart(2, "0");
    const m = String(t % 60).padStart(2, "0");
    slots.push(`${h}:${m}`);
  }
  return slots;
}

/** One day of a schedule edit: a working block, or null start/end for a day off. */
export interface DayScheduleInput {
  weekday: number;
  start: string | null;
  end: string | null;
  slotMinutes: number;
}

export type ScheduleErrorCode = "invalid_schedule" | "invalid_weekday" | "invalid_hours" | "invalid_slot_minutes";

/**
 * Validate a full-week schedule edit. Returns the first failing rule's
 * code. A day is either fully off (start and end null) or a valid block
 * with end strictly after start and an allowed slot length.
 */
export function validateWeeklySchedule(days: DayScheduleInput[]): ScheduleErrorCode | undefined {
  if (!Array.isArray(days) || days.length !== 7) return "invalid_schedule";
  const seen = new Set<number>();
  for (const day of days) {
    if (!Number.isInteger(day.weekday) || day.weekday < 0 || day.weekday > 6 || seen.has(day.weekday)) {
      return "invalid_weekday";
    }
    seen.add(day.weekday);
    if (!(SLOT_MINUTE_CHOICES as readonly number[]).includes(day.slotMinutes)) return "invalid_slot_minutes";
    if (day.start === null && day.end === null) continue; // day off
    if (day.start === null || day.end === null) return "invalid_hours";
    if (!isHhmm(day.start) || !isHhmm(day.end)) return "invalid_hours";
    if (toMinutes(day.end) <= toMinutes(day.start)) return "invalid_hours";
    if (deriveSlots(day.start, day.end, day.slotMinutes).length === 0) return "invalid_hours";
  }
  return undefined;
}

/** Build stored DaySchedule records (with derived slots) from an edit. */
export function buildWeeklySchedule(days: DayScheduleInput[]): DaySchedule[] {
  return [...days]
    .sort((a, b) => a.weekday - b.weekday)
    .map((day) => ({
      weekday: day.weekday,
      start: day.start,
      end: day.end,
      slotMinutes: day.slotMinutes,
      slots: day.start && day.end ? deriveSlots(day.start, day.end, day.slotMinutes) : [],
    }));
}

/** A default week for a newly added doctor: Sat–Wed mornings, 30-minute slots. */
export function defaultWeeklySchedule(): DaySchedule[] {
  const working = new Set([6, 0, 1, 2, 3]); // Sat, Sun, Mon, Tue, Wed
  return buildWeeklySchedule(
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      start: working.has(weekday) ? "09:00" : null,
      end: working.has(weekday) ? "11:30" : null,
      slotMinutes: 30,
    })),
  );
}
