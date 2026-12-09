import type { Appointment } from "./booking";
import { clinicWeekday, dateKeyOf } from "./dates";
import type { LedgerEntry } from "./payments";
import { getDoctor } from "./seed";
import type { Doctor, LocalizedText } from "./types";

/**
 * Clinic analytics (Phase 10) — pure aggregations over the stores the
 * clinic already has. Every number comes from real data (appointments
 * + the payment ledger + working hours); nothing is fabricated, and
 * the same functions back the unit tests and the API route.
 *
 * - Revenue = succeeded visit fees minus refunds in the window.
 *   Subscription charges are what the clinic PAYS the platform, so
 *   they are deliberately excluded — this is the clinic's own
 *   takings, not the platform's billing.
 * - Fill rate = held slots / offered slots over the window (offered
 *   slots come from the doctors' weekly schedules; a day only counts
 *   once it has started, so future days never dilute the rate).
 * - Popular doctors rank by completed + booked visits, with their
 *   paid-fee revenue alongside.
 * - Weekly trend covers the last 7 days ending today.
 */

export interface TopDoctor {
  doctorId: string;
  name: LocalizedText;
  completed: number;
  booked: number;
  revenueToman: number;
}

export interface TrendDay {
  dateKey: string;
  appointments: number;
  revenueToman: number;
}

export interface ClinicAnalytics {
  clinicId: string;
  /** Lookback window in days. */
  days: number;
  periodStart: string;
  periodEnd: string;
  revenueToman: number;
  collectedToman: number;
  refundedToman: number;
  paidVisits: number;
  appointmentsTotal: number;
  completedVisits: number;
  /** Held / offered slots, or null when no slots were offered. */
  fillRate: number | null;
  offeredSlots: number;
  takenSlots: number;
  topDoctors: TopDoctor[];
  weeklyTrend: TrendDay[];
}

export interface AnalyticsInput {
  clinicId: string;
  days: number;
  now: Date;
  appointments: readonly Appointment[];
  ledger: readonly LedgerEntry[];
  doctors: readonly Doctor[];
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

const HELD_STATUSES: Appointment["status"][] = ["booked", "checked_in", "completed"];

export function computeClinicAnalytics(input: AnalyticsInput): ClinicAnalytics {
  const { clinicId, days, now, appointments, ledger, doctors } = input;
  const end = startOfDay(now);
  const start = addDays(end, -(days - 1));
  const periodStart = dateKeyOf(start);
  const periodEnd = dateKeyOf(end);

  const clinicDoctors = doctors.filter((d) => d.clinicId === clinicId);
  const inWindow = (dateKey: string): boolean => dateKey >= periodStart && dateKey <= periodEnd;

  const clinicAppointments = appointments.filter((a) => a.clinicId === clinicId && inWindow(a.dateKey));
  const held = clinicAppointments.filter((a) => HELD_STATUSES.includes(a.status));
  const completed = clinicAppointments.filter((a) => a.status === "completed");
  const paid = clinicAppointments.filter((a) => a.paymentStatus === "paid" && a.status !== "cancelled");

  // Revenue from the ledger (the money record), scoped to the window
  // by the entry's creation day.
  const periodStartMs = start.getTime();
  const periodEndMs = addDays(end, 1).getTime();
  let collected = 0;
  let refunded = 0;
  const revenueByDay = new Map<string, number>();
  for (const entry of ledger) {
    if (entry.clinicId !== clinicId) continue;
    if (entry.createdAt < periodStartMs || entry.createdAt >= periodEndMs) continue;
    const day = dateKeyOf(new Date(entry.createdAt));
    if (entry.kind === "visit_fee" && entry.status === "succeeded") {
      collected += entry.amount;
      revenueByDay.set(day, (revenueByDay.get(day) ?? 0) + entry.amount);
    } else if (entry.kind === "refund" && entry.status === "refunded") {
      refunded += entry.amount;
      revenueByDay.set(day, (revenueByDay.get(day) ?? 0) - entry.amount);
    }
  }

  // Fill rate: offered slots from the weekly schedules of the
  // clinic's doctors, over the days that have started; taken slots
  // are the held appointments on those days.
  let offered = 0;
  let taken = 0;
  const heldByDay = new Map<string, number>();
  for (const a of held) heldByDay.set(a.dateKey, (heldByDay.get(a.dateKey) ?? 0) + 1);
  for (let offset = 0; offset < days; offset++) {
    const day = addDays(start, offset);
    const key = dateKeyOf(day);
    for (const doctor of clinicDoctors) {
      const schedule = doctor.weeklySchedule.find((s) => s.weekday === clinicWeekday(day));
      offered += schedule?.slots.length ?? 0;
    }
    taken += heldByDay.get(key) ?? 0;
  }

  // Popular doctors: completed + booked, with paid-fee revenue.
  const perDoctor = new Map<string, { completed: number; booked: number; revenueToman: number }>();
  for (const a of clinicAppointments) {
    const entry = perDoctor.get(a.doctorId) ?? { completed: 0, booked: 0, revenueToman: 0 };
    if (a.status === "completed") entry.completed += 1;
    if (a.status === "booked" || a.status === "checked_in") entry.booked += 1;
    if (a.paymentStatus === "paid" && a.status !== "cancelled") entry.revenueToman += a.feeToman;
    perDoctor.set(a.doctorId, entry);
  }
  const topDoctors: TopDoctor[] = [...perDoctor.entries()]
    .map(([doctorId, stats]) => {
      const doctor = clinicDoctors.find((d) => d.id === doctorId) ?? getDoctor(doctorId);
      return {
        doctorId,
        name: doctor?.name ?? { fa: doctorId, en: doctorId },
        completed: stats.completed,
        booked: stats.booked,
        revenueToman: stats.revenueToman,
      };
    })
    .sort((a, b) => b.completed + b.booked - (a.completed + a.booked) || b.revenueToman - a.revenueToman)
    .slice(0, 5);

  // Weekly trend: last 7 days, appointments by visit day, revenue by
  // ledger day.
  const appointmentsByDay = new Map<string, number>();
  for (const a of held) appointmentsByDay.set(a.dateKey, (appointmentsByDay.get(a.dateKey) ?? 0) + 1);
  const weeklyTrend: TrendDay[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const key = dateKeyOf(addDays(end, -offset));
    weeklyTrend.push({
      dateKey: key,
      appointments: appointmentsByDay.get(key) ?? 0,
      revenueToman: revenueByDay.get(key) ?? 0,
    });
  }

  return {
    clinicId,
    days,
    periodStart,
    periodEnd,
    revenueToman: collected - refunded,
    collectedToman: collected,
    refundedToman: refunded,
    paidVisits: paid.length,
    appointmentsTotal: clinicAppointments.length,
    completedVisits: completed.length,
    fillRate: offered === 0 ? null : taken / offered,
    offeredSlots: offered,
    takenSlots: taken,
    topDoctors,
    weeklyTrend,
  };
}

/** Parse the `days` query param: 7 / 30 / 90, default 30. */
export function parseAnalyticsDays(value: string | null): number {
  if (value === "7" || value === "90") return Number(value);
  return 30;
}
