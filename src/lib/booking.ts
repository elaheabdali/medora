import { addDays, clinicWeekday, dateKeyOf, parseDateKey, slotDateTime } from "./dates";
import { getDoctor } from "./seed";
import type { Doctor, VisitType } from "./types";

/**
 * Booking engine (Phase 3 — the project's core).
 *
 * Invariants enforced here, in exactly one place:
 *
 * 1. **No overlap.** A doctor can have at most one `booked` appointment
 *    per (date, time) slot. All writes go through AppointmentStore, whose
 *    mutating methods are synchronous check-and-set operations: the
 *    conflict check and the insert happen in the same tick, with no
 *    `await` in between, so two concurrent booking attempts for the same
 *    slot cannot both pass the check — exactly one wins, the other gets
 *    `slot_taken`. (In the Phase 8 database this maps to a unique
 *    constraint on (doctorId, dateKey, time) for booked rows.)
 * 2. **No past bookings.** A slot whose start is <= now is rejected with
 *    `in_the_past`; a past appointment cannot be cancelled or
 *    rescheduled either (`appointment_past`).
 * 3. **Ownership.** A patient can only create, see, cancel or reschedule
 *    their own appointments (`not_owner` otherwise).
 * 4. **Tenancy.** Every appointment carries the `clinicId` of its doctor
 *    (the tenant), copied from the doctor record at write time — never
 *    from client input — so tenant-scoped queries can filter on it.
 * 5. **Lifecycle.** booked → cancelled frees the slot; reschedule claims
 *    the new slot under the same overlap rules and only then frees the
 *    old one, so a failed reschedule never loses the original booking.
 *
 * Slot generation is pure: working hours (DaySchedule start/end/
 * slotMinutes) generate the day's candidate slots; non-working days,
 * past slots and slots already taken by a `booked` appointment are
 * excluded. The discovery pages and this engine share that generation,
 * so what a patient sees as free is exactly what can be booked.
 */

export type BookingErrorCode =
  | "slot_taken"
  | "in_the_past"
  | "not_owner"
  | "not_found"
  | "not_working_day"
  | "invalid_slot"
  | "invalid_visit_type"
  | "already_cancelled"
  | "already_checked_in"
  | "already_completed"
  | "doctor_inactive"
  | "appointment_past";

export class BookingError extends Error {
  readonly code: BookingErrorCode;
  constructor(code: BookingErrorCode, message?: string) {
    super(message ?? code);
    this.name = "BookingError";
    this.code = code;
  }
}

/**
 * Lifecycle (Phase 5 adds check-in): booked → checked_in → completed,
 * or booked → cancelled. A checked_in appointment still holds its slot
 * and can no longer be cancelled or rescheduled by the patient.
 */
export type AppointmentStatus = "booked" | "checked_in" | "cancelled" | "completed";

/**
 * Visit-fee payment state (Phase 6). Payment is a state ON the
 * appointment, tracked separately from the visit lifecycle: booking
 * holds the slot exactly as before (there is deliberately no
 * slot-hold expiry), and the fee can be paid any time from My
 * Appointments. Transitions are guarded in AppointmentStore:
 * unpaid → pending → paid | failed (failed is payable again), and
 * paid → refunded only via a patient cancellation.
 */
export type PaymentStatus = "unpaid" | "pending" | "paid" | "failed" | "refunded";

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  /** Tenant: the clinic the doctor belongs to. Set by the engine. */
  clinicId: string;
  /** Local Gregorian date key "YYYY-MM-DD". */
  dateKey: string;
  /** Local "HH:MM" slot start. */
  time: string;
  visitType: VisitType;
  status: AppointmentStatus;
  /**
   * The doctor's visit fee in integer Toman, snapshotted from the
   * directory at booking time — a later fee edit never reprices an
   * existing booking, and the payment callback verifies against this.
   */
  feeToman: number;
  paymentStatus: PaymentStatus;
  createdAt: number;
  updatedAt: number;
}

/**
 * Whether the patient can (re)open a payment trip for this
 * appointment. "pending" means a trip was already started — starting
 * payment again reuses the same open intent (and its pay link) instead
 * of minting a second trip, so a payer whose gateway page failed to
 * load, or who navigated away mid-payment, always has a way back to
 * the pay link. Without this a "pending" appointment showed no pay
 * button at all and its fee could never be paid.
 *
 * A past slot is never payable: the visit is missed, not merely
 * unpaid — it can neither be attended nor paid for after its Tehran
 * slot has passed. There is no missed/expired status, so a past
 * booked appointment stays "booked" in the store and shows as
 * history; only the pay action is suppressed (the patient list and
 * the payment service share this one rule).
 */
export function isPayableAppointment(
  appointment: Pick<Appointment, "status" | "paymentStatus" | "dateKey" | "time">,
  now: Date = new Date(),
): boolean {
  if (appointment.status !== "booked" && appointment.status !== "checked_in") return false;
  if (
    appointment.paymentStatus !== "unpaid" &&
    appointment.paymentStatus !== "failed" &&
    appointment.paymentStatus !== "pending"
  ) {
    return false;
  }
  const day = parseDateKey(appointment.dateKey);
  if (!day) return false;
  return slotDateTime(day, appointment.time).getTime() > now.getTime();
}

/** Public shape returned by the API (doctor/clinic names resolved by UI). */
export interface DaySlot {
  time: string;
  available: boolean;
}

/** Working-hours slot start times for one day; [] on a day off. */
export function workingSlotsForDay(doctor: Doctor, day: Date): string[] {
  const schedule = doctor.weeklySchedule.find((s) => s.weekday === clinicWeekday(day));
  return schedule ? [...schedule.slots] : [];
}

export function isWorkingDay(doctor: Doctor, day: Date): boolean {
  return workingSlotsForDay(doctor, day).length > 0;
}

/** Keys ("dateKey|time") of slot-holding appointments for a doctor. */
export function takenSlotKeys(appointments: readonly Appointment[], doctorId: string): Set<string> {
  const keys = new Set<string>();
  for (const a of appointments) {
    // booked and checked_in both hold the slot; cancelled/completed do not.
    if (a.doctorId === doctorId && (a.status === "booked" || a.status === "checked_in")) {
      keys.add(`${a.dateKey}|${a.time}`);
    }
  }
  return keys;
}

/**
 * Every slot of a day with its availability: working-hours slots, each
 * flagged unavailable when it is in the past or already booked.
 * Days off return an empty list.
 */
export function getDaySlots(
  doctor: Doctor,
  day: Date,
  appointments: readonly Appointment[],
  now: Date,
): DaySlot[] {
  const taken = takenSlotKeys(appointments, doctor.id);
  const dateKey = dateKeyOf(day);
  return workingSlotsForDay(doctor, day).map((time) => ({
    time,
    available: slotDateTime(day, time) > now && !taken.has(`${dateKey}|${time}`),
  }));
}

/** Free slots for a doctor over the next `days` days, chronological. */
export function generateAvailableSlots(
  doctor: Doctor,
  appointments: readonly Appointment[],
  now: Date,
  days = 14,
): { date: Date; time: string }[] {
  const slots: { date: Date; time: string }[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = addDays(now, offset);
    for (const slot of getDaySlots(doctor, day, appointments, now)) {
      if (slot.available) slots.push({ date: slotDateTime(day, slot.time), time: slot.time });
    }
  }
  return slots.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** Per-day free/total counts over a range — the calendar's dots. */
export function getAvailabilityByDay(
  doctor: Doctor,
  appointments: readonly Appointment[],
  from: Date,
  days: number,
  now: Date,
): { dateKey: string; total: number; free: number }[] {
  const result: { dateKey: string; total: number; free: number }[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = addDays(from, offset);
    const daySlots = getDaySlots(doctor, day, appointments, now);
    if (daySlots.length === 0) continue;
    result.push({
      dateKey: dateKeyOf(day),
      total: daySlots.length,
      free: daySlots.filter((s) => s.available).length,
    });
  }
  return result;
}

export interface BookInput {
  patientId: string;
  doctorId: string;
  dateKey: string;
  time: string;
  visitType: VisitType;
  /** Injected clock for tests; defaults to the real now. */
  now?: Date;
}

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `appt-${Date.now().toString(36)}-${idCounter}`;
}

/**
 * The appointment store — the single write path for appointments.
 *
 * Mutations are synchronous check-and-set: validation, the overlap check
 * and the write happen in one tick with no awaits, which is what makes
 * the no-overlap invariant hold under concurrent requests in Node's
 * single-threaded runtime. Reads return copies/sorted views; callers can
 * never mutate stored records directly.
 */
export class AppointmentStore {
  private appointments: Appointment[] = [];

  /**
   * Phase 8: optional write-through hook (set by server/db-sync.ts
   * when DATABASE_URL is configured). Called after every mutation so
   * the durable store follows the in-memory one; undefined in tests
   * and in memory-only mode, where it is a no-op.
   */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** All appointments (insertion order). Returns the live records — treat as read-only outside tests. */
  all(): Appointment[] {
    return [...this.appointments];
  }

  /**
   * Seed-only insert for historical visits (Phase 4): past appointments
   * can never be created through `book()` (it rejects the past by
   * design), so the demo history is inserted here, verbatim, exactly
   * once per id. Not reachable from any API route.
   */
  insertSeeded(appointment: Appointment): void {
    if (!this.appointments.some((a) => a.id === appointment.id)) {
      this.appointments.push(appointment);
      this.changed();
    }
  }

  /**
   * Read-through seam (appointment read-through): merge a durable
   * Neon row into this instance's cache. A row this instance never
   * saw is added; a row it already holds is replaced only when the
   * durable copy is newer (updatedAt), so a fresher in-memory change
   * is never clobbered by a stale read. Deliberately does NOT call
   * changed(): the row is already durable, and re-persisting the
   * whole table from a possibly stale cache could regress newer
   * state in Neon.
   */
  refresh(appointment: Appointment): void {
    const existing = this.appointments.find((a) => a.id === appointment.id);
    if (!existing) {
      this.appointments.push({ ...appointment });
      return;
    }
    if (appointment.updatedAt > existing.updatedAt) {
      Object.assign(existing, appointment);
    }
  }

  /**
   * Drop a row from this instance's cache, with no write-through:
   * used when a booking's persist failed, so the instance stops
   * serving a booking that never landed in Neon (the phantom row
   * would otherwise keep showing as booked here until restart).
   */
  drop(id: string): void {
    this.appointments = this.appointments.filter((a) => a.id !== id);
  }

  getById(id: string): Appointment | undefined {
    return this.appointments.find((a) => a.id === id);
  }

  listForPatient(patientId: string): Appointment[] {
    return this.appointments
      .filter((a) => a.patientId === patientId)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.time.localeCompare(b.time));
  }

  /** Tenant-scoped list: appointments whose clinic is `clinicId`. */
  listForClinic(clinicId: string): Appointment[] {
    return this.appointments.filter((a) => a.clinicId === clinicId);
  }

  listForDoctor(doctorId: string): Appointment[] {
    return this.appointments.filter((a) => a.doctorId === doctorId);
  }

  /**
   * Validate that a slot could be booked (doctor exists, visit type is
   * offered, working day, real slot time, not in the past) — everything
   * except the overlap check, which is part of the atomic write.
   */
  private validateSlot(doctorId: string, dateKey: string, time: string, visitType: VisitType, now: Date): Doctor {
    const doctor = getDoctor(doctorId);
    if (!doctor) throw new BookingError("not_found", `Unknown doctor: ${doctorId}`);
    if (doctor.active === false) {
      // Phase 5: a deactivated doctor keeps existing appointments but
      // takes no new ones (and disappears from discovery).
      throw new BookingError("doctor_inactive", `Doctor ${doctor.id} is deactivated`);
    }
    if (!doctor.visitTypes.includes(visitType)) {
      throw new BookingError("invalid_visit_type", `Doctor ${doctor.id} does not offer ${visitType} visits`);
    }
    const day = parseDateKey(dateKey);
    if (!day) throw new BookingError("invalid_slot", `Bad date key: ${dateKey}`);
    const daySchedule = doctor.weeklySchedule.find((s) => s.weekday === clinicWeekday(day));
    if (!daySchedule || daySchedule.slots.length === 0) {
      throw new BookingError("not_working_day", `Doctor ${doctor.id} does not work on ${dateKey}`);
    }
    if (!daySchedule.slots.includes(time)) {
      throw new BookingError("invalid_slot", `${time} is not a slot on ${dateKey}`);
    }
    if (slotDateTime(day, time) <= now) {
      throw new BookingError("in_the_past", `Slot ${dateKey} ${time} is in the past`);
    }
    return doctor;
  }

  /** Is this slot held by a `booked` appointment (optionally ignoring one id)? */
  private isTaken(doctorId: string, dateKey: string, time: string, ignoreId?: string): boolean {
    return this.appointments.some(
      (a) =>
        a.id !== ignoreId &&
        a.doctorId === doctorId &&
        a.dateKey === dateKey &&
        a.time === time &&
        (a.status === "booked" || a.status === "checked_in"),
    );
  }

  /**
   * Book a slot. Throws BookingError with a stable code on any rule
   * violation; on success returns the created appointment.
   */
  book(input: BookInput): Appointment {
    const now = input.now ?? new Date();
    const doctor = this.validateSlot(input.doctorId, input.dateKey, input.time, input.visitType, now);
    // --- atomic check-and-set: no await between check and insert ---
    if (this.isTaken(input.doctorId, input.dateKey, input.time)) {
      throw new BookingError("slot_taken", `Slot ${input.dateKey} ${input.time} is already booked`);
    }
    const appointment: Appointment = {
      id: nextId(),
      patientId: input.patientId,
      doctorId: input.doctorId,
      clinicId: doctor.clinicId,
      dateKey: input.dateKey,
      time: input.time,
      visitType: input.visitType,
      status: "booked",
      feeToman: doctor.feeToman,
      paymentStatus: "unpaid",
      createdAt: now.getTime(),
      updatedAt: now.getTime(),
    };
    this.appointments.push(appointment);
    this.changed();
    return appointment;
  }

  /** Cancel a booked appointment; the slot becomes free immediately. */
  cancel(id: string, patientId: string, now: Date = new Date()): Appointment {
    const appointment = this.owned(id, patientId);
    if (appointment.status === "cancelled") {
      throw new BookingError("already_cancelled", `Appointment ${id} is already cancelled`);
    }
    // Phase 5 lifecycle: once the patient has checked in at the clinic,
    // the visit is underway — reception/doctor own it from here, and the
    // patient can no longer cancel (or reschedule) it.
    if (appointment.status === "checked_in") {
      throw new BookingError("already_checked_in", `Appointment ${id} is already checked in`);
    }
    if (appointment.status === "completed") {
      throw new BookingError("already_completed", `Appointment ${id} is already completed`);
    }
    this.assertNotPast(appointment, now);
    appointment.status = "cancelled";
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  /**
   * Check a patient in at reception (Phase 5). Scope (the appointment
   * belongs to the secretary's clinic) is the caller's responsibility —
   * see lib/staff.ts; the store enforces only the lifecycle transition:
   * booked → checked_in, exactly once.
   */
  checkIn(id: string, now: Date = new Date()): Appointment {
    const appointment = this.getById(id);
    if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${id}`);
    if (appointment.status === "checked_in") {
      throw new BookingError("already_checked_in", `Appointment ${id} is already checked in`);
    }
    if (appointment.status === "cancelled") {
      throw new BookingError("already_cancelled", `Appointment ${id} is cancelled`);
    }
    if (appointment.status === "completed") {
      throw new BookingError("already_completed", `Appointment ${id} is already completed`);
    }
    appointment.status = "checked_in";
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  /**
   * Complete a visit (Phase 5): booked or checked_in → completed.
   * Ownership (only the appointment's own doctor) is the caller's
   * responsibility — see lib/staff.ts; the store enforces the lifecycle.
   * Completing frees the slot (a completed visit no longer holds it),
   * matching the Phase 3 taken-slot semantics.
   */
  complete(id: string, now: Date = new Date()): Appointment {
    const appointment = this.getById(id);
    if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${id}`);
    if (appointment.status === "cancelled") {
      throw new BookingError("already_cancelled", `Appointment ${id} is cancelled`);
    }
    if (appointment.status === "completed") {
      throw new BookingError("already_completed", `Appointment ${id} is already completed`);
    }
    appointment.status = "completed";
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  /**
   * Move an appointment to a new slot. The new slot is claimed under the
   * same overlap rules BEFORE the old slot is released, so a failed
   * reschedule leaves the original booking untouched.
   */
  reschedule(
    id: string,
    patientId: string,
    target: { dateKey: string; time: string; visitType?: VisitType },
    now: Date = new Date(),
  ): Appointment {
    const appointment = this.owned(id, patientId);
    if (appointment.status === "cancelled") {
      throw new BookingError("already_cancelled", `Appointment ${id} is cancelled`);
    }
    if (appointment.status === "checked_in") {
      throw new BookingError("already_checked_in", `Appointment ${id} is already checked in`);
    }
    if (appointment.status === "completed") {
      throw new BookingError("already_completed", `Appointment ${id} is already completed`);
    }
    this.assertNotPast(appointment, now);
    if (appointment.dateKey === target.dateKey && appointment.time === target.time) {
      return appointment; // no-op move to the same slot
    }
    // Claim the new slot first: validate it and check overlap (ignoring
    // this appointment's own current slot) in the same tick. Only when
    // the claim succeeds is the record moved — which frees the old slot
    // in the same write — so a failed reschedule keeps the original
    // booking untouched.
    this.validateSlot(
      appointment.doctorId,
      target.dateKey,
      target.time,
      target.visitType ?? appointment.visitType,
      now,
    );
    if (this.isTaken(appointment.doctorId, target.dateKey, target.time, appointment.id)) {
      throw new BookingError("slot_taken", `Slot ${target.dateKey} ${target.time} is already booked`);
    }
    appointment.dateKey = target.dateKey;
    appointment.time = target.time;
    if (target.visitType) appointment.visitType = target.visitType;
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  /* ---------------------------------------------------------------- */
  /* Visit-fee payment transitions (Phase 6)                           */
  /*                                                                   */
  /* Guarded here, in the single write path, like every other state   */
  /* change: each method applies only from its legal source states    */
  /* and returns undefined when the transition does not apply, so a   */
  /* replayed or out-of-order payment event can never move an         */
  /* appointment backwards.                                           */
  /* ---------------------------------------------------------------- */

  private transitionPayment(id: string, from: PaymentStatus[], to: PaymentStatus, now: Date): Appointment | undefined {
    const appointment = this.getById(id);
    if (!appointment || !from.includes(appointment.paymentStatus)) return undefined;
    appointment.paymentStatus = to;
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  /** A gateway trip started: unpaid/failed → pending. */
  markPaymentPending(id: string, now: Date = new Date()): Appointment | undefined {
    return this.transitionPayment(id, ["unpaid", "failed"], "pending", now);
  }

  /** The gateway verified the money: → paid (from any pre-payment state). */
  markPaid(id: string, now: Date = new Date()): Appointment | undefined {
    return this.transitionPayment(id, ["unpaid", "pending", "failed"], "paid", now);
  }

  /** The gateway trip failed/was cancelled: pending → failed (payable again). */
  markPaymentFailed(id: string, now: Date = new Date()): Appointment | undefined {
    return this.transitionPayment(id, ["pending"], "failed", now);
  }

  /**
   * Refund on cancellation: only a PAID appointment whose visit was
   * cancelled can become refunded — the money state follows the
   * lifecycle, never the other way round.
   */
  markRefunded(id: string, now: Date = new Date()): Appointment | undefined {
    const appointment = this.getById(id);
    if (!appointment || appointment.status !== "cancelled" || appointment.paymentStatus !== "paid") return undefined;
    appointment.paymentStatus = "refunded";
    appointment.updatedAt = now.getTime();
    this.changed();
    return appointment;
  }

  private owned(id: string, patientId: string): Appointment {
    const appointment = this.getById(id);
    if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${id}`);
    if (appointment.patientId !== patientId) {
      throw new BookingError("not_owner", `Appointment ${id} belongs to another patient`);
    }
    return appointment;
  }

  private assertNotPast(appointment: Appointment, now: Date): void {
    const day = parseDateKey(appointment.dateKey);
    if (day && slotDateTime(day, appointment.time) <= now) {
      throw new BookingError("appointment_past", `Appointment ${appointment.id} is in the past`);
    }
  }
}

/**
 * The process-wide store (in-memory; Prisma/Neon replaces it in Phase 8).
 * API routes and server components share this single instance, which is
 * what makes the check-and-set invariant meaningful at runtime. It is
 * pinned to `globalThis` because Next.js production builds can give
 * RSC and route-handler layers separate module instances of the same
 * file — the global pin guarantees one store per process (the same
 * pattern Prisma uses for its client).
 */
const storeGlobal = globalThis as unknown as { __medoraAppointments?: AppointmentStore };
export const appointmentStore: AppointmentStore = (storeGlobal.__medoraAppointments ??= new AppointmentStore());
