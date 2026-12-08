import { appointmentStore, BookingError, type Appointment } from "./booking";
import { clinicWeekday, dateKeyOf, parseDateKey, slotDateTime } from "./dates";
import { recordStore, type Prescription, type PrescriptionItem } from "./patient";
import { notifyCheckIn, notifyVisitCompleted } from "./patient-seed";
import { buildWeeklySchedule, defaultWeeklySchedule, validateWeeklySchedule, type DayScheduleInput } from "./schedule";
import { paymentLedger } from "./payments";
import { aiSummaryStore, getAiProvider, type AiVisitSummary, type VisitSummaryContent } from "./ai";
import {
  addDoctor,
  DOCTORS,
  getClinic,
  getDoctor,
  INSURANCES,
  setDoctorActive,
  SPECIALTIES,
  updateClinic,
  updateDoctorSchedule,
  type ClinicSettingsPatch,
} from "./seed";
import { assertCanAddDoctor, ensureSubscriptionSeed, subscriptionStore } from "./subscriptions";
import { TenantAccessError } from "./tenant";
import type { DaySchedule, Doctor, LocalizedText, VisitType } from "./types";
import { findUserById, type User } from "./users";

/**
 * Staff domain (Phase 5 — doctor panel + clinic panel).
 *
 * Every function here takes the signed-in `User` record (re-derived from
 * the session by the API layer) and derives ALL scope from it:
 *
 * - A doctor acts only on their own profile (`user.doctorId`): their
 *   queue, their patients, their schedule, their appointments to
 *   complete. There is no doctor-id parameter a client could forge —
 *   where an appointment id is supplied, ownership is checked against
 *   the appointment's own doctor/clinic before anything happens.
 * - A secretary acts only on their own clinic (`user.clinicId`):
 *   cross-clinic queue reads, check-ins, doctor management and settings
 *   are rejected with TenantAccessError, extending the Phase 2 tenant
 *   guarantees to the whole Phase 5 surface.
 *
 * Writes go through the existing single write paths: AppointmentStore
 * for lifecycle transitions, RecordStore for prescriptions, the seed
 * directory helpers for schedule/doctor/clinic records — so a schedule
 * edit is immediately the schedule the booking engine generates slots
 * from, and a prescription written here is the one the patient reads in
 * their Phase 4 medical record.
 */

export type StaffErrorCode =
  | "invalid_input"
  | "invalid_schedule"
  | "invalid_weekday"
  | "invalid_hours"
  | "invalid_slot_minutes"
  | "not_found"
  | "forbidden";

export class StaffError extends Error {
  readonly code: StaffErrorCode;
  constructor(code: StaffErrorCode, message?: string) {
    super(message ?? code);
    this.name = "StaffError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Identity helpers                                                    */
/* ------------------------------------------------------------------ */

/** The doctor profile a doctor user signs in as. */
export function requireDoctorProfile(user: User): Doctor {
  if (user.role !== "doctor" || !user.doctorId) {
    throw new StaffError("forbidden", `User ${user.id} is not a doctor`);
  }
  const doctor = getDoctor(user.doctorId);
  if (!doctor) throw new StaffError("not_found", `Unknown doctor profile: ${user.doctorId}`);
  return doctor;
}

/** The clinic a secretary user belongs to. */
export function requireSecretaryClinicId(user: User): string {
  if (user.role !== "secretary" || !user.clinicId) {
    throw new StaffError("forbidden", `User ${user.id} is not a clinic secretary`);
  }
  return user.clinicId;
}

/* ------------------------------------------------------------------ */
/* Doctor: queue + patients                                            */
/* ------------------------------------------------------------------ */

export interface DoctorQueue {
  today: Appointment[];
  upcoming: Appointment[];
  history: Appointment[];
}

const bySlot = (a: Appointment, b: Appointment) => a.dateKey.localeCompare(b.dateKey) || a.time.localeCompare(b.time);
const bySlotDesc = (a: Appointment, b: Appointment) => b.dateKey.localeCompare(a.dateKey) || b.time.localeCompare(a.time);

function slotStart(a: Appointment): Date | undefined {
  const day = parseDateKey(a.dateKey);
  return day ? slotDateTime(day, a.time) : undefined;
}

/** Split one doctor's appointments into today / upcoming / history. */
export function doctorQueue(doctorId: string, now: Date = new Date()): DoctorQueue {
  const todayKey = dateKeyOf(now);
  const mine = appointmentStore.listForDoctor(doctorId);
  const today = mine
    .filter((a) => a.dateKey === todayKey && a.status !== "cancelled")
    .sort(bySlot);
  const upcoming = mine
    .filter((a) => {
      if (a.status !== "booked" && a.status !== "checked_in") return false;
      if (a.dateKey === todayKey) return false;
      const start = slotStart(a);
      return start ? start > now : false;
    })
    .sort(bySlot);
  const history = mine
    .filter((a) => {
      if (a.dateKey === todayKey && a.status !== "cancelled") return false;
      if (a.status === "completed" || a.status === "cancelled") return true;
      const start = slotStart(a);
      return start ? start <= now : false;
    })
    .sort(bySlotDesc);
  return { today, upcoming, history };
}

export interface DoctorPatient {
  patientId: string;
  name: LocalizedText;
  /** Non-cancelled appointments with this doctor. */
  visits: number;
  completedVisits: number;
  lastVisitDateKey: string;
}

/** Distinct patients of one doctor, from the real appointment store. */
export function doctorPatients(doctorId: string): DoctorPatient[] {
  const byPatient = new Map<string, DoctorPatient>();
  for (const a of appointmentStore.listForDoctor(doctorId)) {
    if (a.status === "cancelled") continue;
    const entry = byPatient.get(a.patientId) ?? {
      patientId: a.patientId,
      name: findUserById(a.patientId)?.name ?? { fa: a.patientId, en: a.patientId },
      visits: 0,
      completedVisits: 0,
      lastVisitDateKey: a.dateKey,
    };
    entry.visits += 1;
    if (a.status === "completed") entry.completedVisits += 1;
    if (a.dateKey > entry.lastVisitDateKey) entry.lastVisitDateKey = a.dateKey;
    byPatient.set(a.patientId, entry);
  }
  return [...byPatient.values()].sort((a, b) => b.lastVisitDateKey.localeCompare(a.lastVisitDateKey));
}

/* ------------------------------------------------------------------ */
/* Doctor: working-hours management                                    */
/* ------------------------------------------------------------------ */

export interface ScheduleUpdateResult {
  schedule: DaySchedule[];
  /**
   * Future booked/checked-in appointments whose slot the new schedule
   * no longer offers. They are NOT deleted or moved — the doctor sees
   * them listed so they can contact the patients; the bookings keep
   * holding their original slots until cancelled/rescheduled.
   */
  affectedBookings: Appointment[];
}

/** Future, still-active appointments that a new schedule stops offering. */
export function affectedBySchedule(doctorId: string, schedule: DaySchedule[], now: Date): Appointment[] {
  return appointmentStore
    .listForDoctor(doctorId)
    .filter((a) => {
      if (a.status !== "booked" && a.status !== "checked_in") return false;
      const start = slotStart(a);
      if (!start || start <= now) return false;
      const day = parseDateKey(a.dateKey);
      if (!day) return false;
      const daySchedule = schedule.find((s) => s.weekday === clinicWeekday(day));
      return !daySchedule || !daySchedule.slots.includes(a.time);
    })
    .sort(bySlot);
}

/**
 * Replace the signed-in doctor's own weekly schedule. The new hours are
 * written to the live directory record, so the booking engine, the
 * slots/availability endpoints and discovery generate from them on the
 * very next read.
 */
export function updateOwnSchedule(user: User, days: DayScheduleInput[], now: Date = new Date()): ScheduleUpdateResult {
  const doctor = requireDoctorProfile(user);
  const error = validateWeeklySchedule(days);
  if (error) throw new StaffError(error);
  const schedule = buildWeeklySchedule(days);
  updateDoctorSchedule(doctor.id, schedule);
  return { schedule, affectedBookings: affectedBySchedule(doctor.id, schedule, now) };
}

/* ------------------------------------------------------------------ */
/* Doctor: complete visit + prescription                               */
/* ------------------------------------------------------------------ */

export interface PrescriptionInput {
  items: PrescriptionItem[];
  notes: LocalizedText;
}

export function validatePrescription(input: PrescriptionInput): StaffErrorCode | undefined {
  if (!input || !Array.isArray(input.items) || input.items.length === 0 || input.items.length > 20) {
    return "invalid_input";
  }
  for (const item of input.items) {
    if (!item || typeof item.dosage !== "string" || item.dosage.trim() === "") return "invalid_input";
    if (!item.name || item.name.fa.trim() === "" || item.name.en.trim() === "") return "invalid_input";
    if (!item.instructions || typeof item.instructions.fa !== "string" || typeof item.instructions.en !== "string") {
      return "invalid_input";
    }
  }
  if (!input.notes || typeof input.notes.fa !== "string" || typeof input.notes.en !== "string") return "invalid_input";
  return undefined;
}

let rxCounter = 0;

export interface CompleteVisitResult {
  appointment: Appointment;
  prescription?: Prescription;
  /** The AI summary generated from the visit notes (Phase 9). */
  aiSummary?: AiVisitSummary;
}

export interface VisitNotesInput {
  fa: string;
  en: string;
}

/**
 * Validate raw visit notes (Phase 9): either language may be empty,
 * but at least one must carry text, and neither may exceed 2000 chars.
 */
export function validateVisitNotes(notes: VisitNotesInput): StaffErrorCode | undefined {
  if (typeof notes.fa !== "string" || typeof notes.en !== "string") return "invalid_input";
  if (notes.fa.trim() === "" && notes.en.trim() === "") return "invalid_input";
  if (notes.fa.length > 2000 || notes.en.length > 2000) return "invalid_input";
  return undefined;
}

/**
 * Build the AI visit summary for one of the doctor's own appointments
 * WITHOUT completing it — the preview behind the "Generate AI summary"
 * button in the complete-visit form. Ownership and lifecycle are
 * checked exactly as in completeVisit (own doctor, own clinic, not
 * cancelled, not already completed), so a preview can never leak
 * another doctor's visit. Nothing is stored here; the caller decides
 * whether to send the notes with the completion.
 */
export function previewAiSummary(
  user: User,
  appointmentId: string,
  notes: VisitNotesInput,
  prescriptionItems: { name: LocalizedText }[] = [],
): VisitSummaryContent {
  const doctor = requireDoctorProfile(user);
  const appointment = appointmentStore.getById(appointmentId);
  if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${appointmentId}`);
  if (appointment.clinicId !== user.clinicId) {
    throw new TenantAccessError(`Appointment ${appointmentId} belongs to another tenant`);
  }
  if (appointment.doctorId !== doctor.id) {
    throw new BookingError("not_owner", `Appointment ${appointmentId} belongs to another doctor`);
  }
  if (appointment.status === "cancelled") {
    throw new BookingError("already_cancelled", `Appointment ${appointmentId} is cancelled`);
  }
  if (appointment.status === "completed") {
    throw new BookingError("already_completed", `Appointment ${appointmentId} is already completed`);
  }
  const error = validateVisitNotes(notes);
  if (error) throw new StaffError(error);
  return getAiProvider().buildVisitSummary({
    notes: { fa: notes.fa, en: notes.en },
    specialtyId: doctor.specialtyId,
    prescriptionItems,
  });
}

/**
 * Complete one of the doctor's own appointments and (optionally) write
 * its prescription. Order matters: ownership and prescription validity
 * are checked BEFORE the lifecycle transition, so a rejected request
 * never completes the visit; the prescription is stored only after the
 * engine commits the completion, and the patient is notified last.
 *
 * Phase 9: when the doctor also writes raw visit notes (or a
 * prescription, whose notes are the raw notes), the AI provider builds
 * a structured visit summary from them and it is stored in the
 * patient record next to the prescription — generated server-side from
 * the submitted notes, never trusted from the client.
 */
export function completeVisit(
  user: User,
  appointmentId: string,
  prescriptionInput?: PrescriptionInput,
  now: Date = new Date(),
  visitNotes?: VisitNotesInput,
): CompleteVisitResult {
  const doctor = requireDoctorProfile(user);
  const appointment = appointmentStore.getById(appointmentId);
  if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${appointmentId}`);
  if (appointment.clinicId !== user.clinicId) {
    throw new TenantAccessError(`Appointment ${appointmentId} belongs to another tenant`);
  }
  if (appointment.doctorId !== doctor.id) {
    throw new BookingError("not_owner", `Appointment ${appointmentId} belongs to another doctor`);
  }
  if (prescriptionInput) {
    const error = validatePrescription(prescriptionInput);
    if (error) throw new StaffError(error);
  }
  if (visitNotes) {
    const error = validateVisitNotes(visitNotes);
    if (error) throw new StaffError(error);
  }
  const completed = appointmentStore.complete(appointmentId, now);
  let prescription: Prescription | undefined;
  if (prescriptionInput) {
    rxCounter += 1;
    prescription = {
      id: `rx-${Date.now().toString(36)}-${rxCounter}`,
      appointmentId: completed.id,
      patientId: completed.patientId,
      doctorId: doctor.id,
      clinicId: completed.clinicId,
      items: prescriptionInput.items,
      notes: prescriptionInput.notes,
      issuedAt: now.getTime(),
    };
    recordStore.add(prescription);
  }
  let aiSummary: AiVisitSummary | undefined;
  const summaryNotes = visitNotes ?? prescription?.notes;
  if (summaryNotes) {
    const content = getAiProvider().buildVisitSummary({
      notes: { fa: summaryNotes.fa, en: summaryNotes.en },
      specialtyId: doctor.specialtyId,
      prescriptionItems: prescription?.items ?? [],
    });
    aiSummary = aiSummaryStore.save({
      appointmentId: completed.id,
      patientId: completed.patientId,
      doctorId: doctor.id,
      clinicId: completed.clinicId,
      content,
      provider: "demo",
    });
  }
  notifyVisitCompleted(completed, Boolean(prescription));
  return { appointment: completed, prescription, aiSummary };
}

/* ------------------------------------------------------------------ */
/* Clinic: reception queue + check-in                                  */
/* ------------------------------------------------------------------ */

/** One day's appointments for a clinic, ordered by slot time. */
export function clinicQueue(clinicId: string, dateKey: string): Appointment[] {
  return appointmentStore
    .listForClinic(clinicId)
    .filter((a) => a.dateKey === dateKey)
    .sort(bySlot);
}

/** Check a patient in at the secretary's own clinic reception. */
export function checkInForClinic(user: User, appointmentId: string, now: Date = new Date()): Appointment {
  const clinicId = requireSecretaryClinicId(user);
  const appointment = appointmentStore.getById(appointmentId);
  if (!appointment) throw new BookingError("not_found", `Unknown appointment: ${appointmentId}`);
  if (appointment.clinicId !== clinicId) {
    throw new TenantAccessError(`Appointment ${appointmentId} belongs to another tenant`);
  }
  const updated = appointmentStore.checkIn(appointmentId, now);
  notifyCheckIn(updated);
  return updated;
}

/* ------------------------------------------------------------------ */
/* Clinic: doctor management                                           */
/* ------------------------------------------------------------------ */

/** All doctors of a clinic (active and deactivated), for management. */
export function listClinicDoctors(clinicId: string): Doctor[] {
  return DOCTORS.filter((d) => d.clinicId === clinicId);
}

export interface NewDoctorInput {
  name: LocalizedText;
  specialtyId: string;
  feeToman: number;
  visitTypes: VisitType[];
  insurances?: string[];
  experienceYears?: number;
  bio?: LocalizedText;
}

export function validateNewDoctor(input: NewDoctorInput): StaffErrorCode | undefined {
  if (!input || !input.name || input.name.fa.trim() === "" || input.name.en.trim() === "") return "invalid_input";
  if (!SPECIALTIES.some((s) => s.id === input.specialtyId)) return "invalid_input";
  if (!Number.isInteger(input.feeToman) || input.feeToman <= 0) return "invalid_input";
  if (!Array.isArray(input.visitTypes) || input.visitTypes.length === 0) return "invalid_input";
  if (!input.visitTypes.every((v) => v === "in-person" || v === "online")) return "invalid_input";
  if (input.insurances !== undefined) {
    if (!Array.isArray(input.insurances) || !input.insurances.every((i) => INSURANCES.some((x) => x.id === i))) {
      return "invalid_input";
    }
  }
  if (input.experienceYears !== undefined && (!Number.isInteger(input.experienceYears) || input.experienceYears < 0 || input.experienceYears > 60)) {
    return "invalid_input";
  }
  return undefined;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/^dr\.?\s+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

let newDoctorCounter = 0;

/**
 * Add a doctor to the secretary's own clinic. The clinic (and therefore
 * the city) comes from the secretary's record, never from the request;
 * the new doctor starts on the default schedule and appears in public
 * discovery immediately.
 */
export function addClinicDoctor(user: User, input: NewDoctorInput): Doctor {
  const clinicId = requireSecretaryClinicId(user);
  const error = validateNewDoctor(input);
  if (error) throw new StaffError(error);
  // Phase 6 enforcement: a live subscription is required and the
  // plan's ACTIVE-doctor cap blocks the add (BillingError:
  // subscription_inactive / plan_doctor_cap). Existing doctors are
  // grandfathered — the cap never removes anyone, it only gates adds.
  ensureSubscriptionSeed();
  const activeCount = DOCTORS.filter((d) => d.clinicId === clinicId && d.active !== false).length;
  assertCanAddDoctor(subscriptionStore, paymentLedger, clinicId, activeCount);
  const clinic = getClinic(clinicId);
  newDoctorCounter += 1;
  const base = `dr-${slugify(input.name.en) || "doctor"}`;
  let id = base;
  while (getDoctor(id)) {
    newDoctorCounter += 1;
    id = `${base}-${newDoctorCounter}`;
  }
  const doctor: Doctor = {
    id,
    name: input.name,
    specialtyId: input.specialtyId,
    clinicId,
    cityId: clinic.cityId,
    city: clinic.city,
    insurances: input.insurances ?? [...clinic.insurances],
    visitTypes: input.visitTypes,
    rating: 0,
    reviewsCount: 0,
    feeToman: input.feeToman,
    experienceYears: input.experienceYears ?? 1,
    bio: input.bio ?? {
      fa: "پزشک تازه‌پیوسته به کلینیک؛ معرفی کامل به‌زودی اضافه می‌شود.",
      en: "Recently joined the clinic; a full profile is coming soon.",
    },
    weeklySchedule: defaultWeeklySchedule(),
    bookedSeed: 0,
    active: true,
  };
  return addDoctor(doctor);
}

/** Activate/deactivate one of the secretary's own clinic's doctors. */
export function setClinicDoctorActive(user: User, doctorId: string, active: boolean): Doctor {
  const clinicId = requireSecretaryClinicId(user);
  const doctor = getDoctor(doctorId);
  if (!doctor) throw new StaffError("not_found", `Unknown doctor: ${doctorId}`);
  if (doctor.clinicId !== clinicId) {
    throw new TenantAccessError(`Doctor ${doctorId} belongs to another tenant`);
  }
  const updated = setDoctorActive(doctorId, active);
  if (!updated) throw new StaffError("not_found", `Unknown doctor: ${doctorId}`);
  return updated;
}

/* ------------------------------------------------------------------ */
/* Clinic: settings                                                    */
/* ------------------------------------------------------------------ */

export function validateClinicSettings(patch: ClinicSettingsPatch): StaffErrorCode | undefined {
  if (!patch || typeof patch !== "object") return "invalid_input";
  if (patch.name !== undefined && (patch.name.fa.trim() === "" || patch.name.en.trim() === "")) return "invalid_input";
  if (patch.address !== undefined && (patch.address.fa.trim() === "" || patch.address.en.trim() === "")) return "invalid_input";
  if (patch.phone !== undefined && !/^[\d\s()+-]{7,20}$/.test(patch.phone)) return "invalid_input";
  if (patch.insurances !== undefined) {
    if (!Array.isArray(patch.insurances) || patch.insurances.length === 0) return "invalid_input";
    if (!patch.insurances.every((i) => INSURANCES.some((x) => x.id === i))) return "invalid_input";
  }
  return undefined;
}

/** Edit the secretary's own clinic settings (name/address/phone/insurances). */
export function updateOwnClinicSettings(user: User, patch: ClinicSettingsPatch) {
  const clinicId = requireSecretaryClinicId(user);
  const error = validateClinicSettings(patch);
  if (error) throw new StaffError(error);
  const clinic = updateClinic(clinicId, patch);
  if (!clinic) throw new StaffError("not_found", `Unknown clinic: ${clinicId}`);
  return clinic;
}
