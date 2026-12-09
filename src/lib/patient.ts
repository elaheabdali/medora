import type { LocalizedText } from "./types";
import { parseDateKey, slotDateTime } from "./dates";

/**
 * Patient domain (Phase 4 — patient panel + medical record).
 *
 * Three in-memory stores live here, all keyed by patient id and all
 * enforcing ownership at the store boundary (the API layer only adds
 * session/role checks on top):
 *
 * - PatientProfileStore — editable profile (name, national code, birth
 *   date, gender, blood type, allergies, medical notes). National codes
 *   are validated with the real Iranian checksum, the same algorithm
 *   Qestino uses for credit applications.
 * - MedicalDocumentStore — patient-uploaded documents (lab results,
 *   imaging, other), validated like Qestino's document uploader
 *   (JPG/PNG/WebP/PDF, ≤ 2 MB, declared size cross-checked against the
 *   data-URL payload) and stored as data URLs. NOTE: data-URL storage
 *   is demo storage; production object storage arrives in Phase 8.
 * - RecordStore — prescriptions attached to past (completed) visits.
 *   A record is only ever returned to the patient who owns the visit.
 * - NotificationStore — the persisted feed behind the SSE stream.
 *   Events are stored first and pushed to subscribers second: the SSE
 *   stream is a live hint, the stored list is the source of truth, so a
 *   reconnect never loses an unread item. Single-process in-memory
 *   pub/sub — the same documented limitation as the rest of the demo
 *   data layer until Phase 8.
 */

/* ------------------------------------------------------------------ */
/* Upcoming appointments — Tehran-anchored (dashboard fix).            */
/*                                                                     */
/* The dashboard's "next appointment" used to build the slot instant   */
/* with browser-local setHours(), so "upcoming" was computed in the    */
/* client's timezone, not clinic time: a 11:00 Tehran appointment      */
/* still counted as upcoming at 15:58 Tehran in a browser west of     */
/* Tehran. Slot times are Tehran wall time (see lib/dates.ts), so the  */
/* instant must come from slotDateTime() — the same helper the booking */
/* engine uses — never from local wall-clock fields.                   */
/* ------------------------------------------------------------------ */

/** Minimal shape of an appointment as the patient API presents it. */
export interface UpcomingAppointmentInput {
  id?: string;
  date: string;
  time: string;
  status: string;
}

/**
 * The id of the Phase 7 demo visit fixture (see lib/patient-seed.ts):
 * an online appointment a few minutes ahead, seeded on demand so the
 * visit room is always joinable in the demo. It lives in the real
 * appointment store — the room resolves its parties from it — but it
 * is a room fixture, not a booking the patient made, so it must never
 * count as an upcoming appointment. The constant lives here (not in
 * patient-seed.ts) because this module needs it and patient-seed
 * already imports from here; defining it there would be a cycle.
 */
export const VISIT_APPOINTMENT_ID = "appt-seed-visit";

/** The instant of an appointment (Tehran-anchored); undefined for a bad date key. */
export function appointmentInstant(a: UpcomingAppointmentInput): Date | undefined {
  const day = parseDateKey(a.date);
  if (!day) return undefined;
  return slotDateTime(day, a.time);
}

/** Booked appointments still in the future (clinic time), soonest first. */
export function upcomingAppointments<T extends UpcomingAppointmentInput>(
  appointments: readonly T[],
  now: Date = new Date(),
): T[] {
  return appointments
    .filter((a) => a.status === "booked")
    // The demo visit seed is excluded by isUpcomingAppointment()
    // (see below): it is a room fixture, not a booking the patient
    // made, so it must never count as an upcoming appointment — in
    // the dashboard or in the appointments tab's Upcoming filter.
    .filter((a) => isUpcomingAppointment(a, now))
    .sort((a, b) => (appointmentInstant(a)?.getTime() ?? 0) - (appointmentInstant(b)?.getTime() ?? 0));
}

/**
 * Whether an appointment's Tehran slot has already passed (defaults
 * to now). The same bug class as the dashboard's "next appointment":
 * MyAppointments used to build the slot instant with browser-local
 * setHours(), so "past" was computed in the client's timezone, not
 * clinic time — an 11:00 Tehran visit still looked actionable at
 * 15:58 Tehran in a browser west of Tehran. A bad date key counts as
 * past, matching the old behaviour (it hid the actions).
 */
export function isPastAppointment(a: UpcomingAppointmentInput, now: Date = new Date()): boolean {
  const when = appointmentInstant(a);
  return when ? when.getTime() <= now.getTime() : true;
}

/**
 * Whether an appointment counts as "upcoming" for the patient panel's
 * Upcoming / Past filter (Phase 11): still actionable — booked or
 * checked in — and its Tehran slot has not passed yet. A cancelled or
 * completed visit is past even when its slot is still in the future,
 * and a bad date key counts as past, matching isPastAppointment().
 * The demo visit seed (see VISIT_APPOINTMENT_ID) never counts: it is
 * a room fixture the panel re-seeds on every render, ~5 minutes
 * ahead, and without this it inflates the upcoming count (a phantom
 * third upcoming appointment) and poses as the patient's next visit.
 * The exclusion lives here alone so the dashboard count and the
 * appointments tab's Upcoming count can never disagree again.
 */
export function isUpcomingAppointment(a: UpcomingAppointmentInput, now: Date = new Date()): boolean {
  if (a.id === VISIT_APPOINTMENT_ID) return false;
  if (a.status !== "booked" && a.status !== "checked_in") return false;
  return !isPastAppointment(a, now);
}

/* ------------------------------------------------------------------ */
/* Iranian national code (کد ملی) checksum — same algorithm as Qestino */
/* ------------------------------------------------------------------ */

/**
 * Validate an Iranian national code.
 * Rules: exactly 10 digits, not all identical, and the check digit
 * (10th) must satisfy: sum(digit[i] * (10 - i)) for i=0..8, mod 11;
 * if remainder < 2 the check digit equals the remainder, otherwise
 * it equals 11 - remainder.
 */
export function validateNationalCode(code: string): boolean {
  if (!/^\d{10}$/.test(code)) return false;
  if (/^(\d)\1{9}$/.test(code)) return false; // 1111111111 etc. pass the math but are invalid
  const digits = code.split("").map(Number);
  const sum = digits.slice(0, 9).reduce((acc, d, i) => acc + d * (10 - i), 0);
  const remainder = sum % 11;
  const check = digits[9];
  return remainder < 2 ? check === remainder : check === 11 - remainder;
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

export type Gender = "female" | "male" | "other";
export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];

export interface PatientProfile {
  patientId: string;
  fullName: LocalizedText;
  nationalCode: string;
  /** Local Gregorian date key "YYYY-MM-DD", or "" when unset. */
  birthDate: string;
  gender: Gender | "";
  bloodType: BloodType | "";
  allergies: string;
  medicalNotes: string;
}

export type ProfilePatch = Partial<Omit<PatientProfile, "patientId">>;

export type ProfileErrorCode = "invalid_national_code" | "invalid_birth_date" | "invalid_input" | "not_found";

/** Validate a profile patch; returns the first failing rule's code. */
export function validateProfilePatch(patch: ProfilePatch, now: Date = new Date()): ProfileErrorCode | undefined {
  if (patch.nationalCode !== undefined && patch.nationalCode !== "" && !validateNationalCode(patch.nationalCode)) {
    return "invalid_national_code";
  }
  if (patch.birthDate !== undefined && patch.birthDate !== "") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(patch.birthDate);
    if (!match) return "invalid_birth_date";
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const isReal =
      date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]);
    if (!isReal || date > now) return "invalid_birth_date";
  }
  if (patch.gender !== undefined && patch.gender !== "" && !["female", "male", "other"].includes(patch.gender)) {
    return "invalid_input";
  }
  if (patch.bloodType !== undefined && patch.bloodType !== "" && !(BLOOD_TYPES as readonly string[]).includes(patch.bloodType)) {
    return "invalid_input";
  }
  if (patch.fullName !== undefined) {
    const { fa, en } = patch.fullName;
    if (typeof fa !== "string" || typeof en !== "string" || fa.trim() === "" || en.trim() === "") return "invalid_input";
  }
  for (const key of ["allergies", "medicalNotes", "nationalCode"] as const) {
    if (patch[key] !== undefined && typeof patch[key] !== "string") return "invalid_input";
  }
  return undefined;
}

export class PatientProfileStore {
  private profiles = new Map<string, PatientProfile>();

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  seed(profile: PatientProfile): void {
    if (!this.profiles.has(profile.patientId)) this.profiles.set(profile.patientId, { ...profile });
  }

  get(patientId: string): PatientProfile | undefined {
    const profile = this.profiles.get(patientId);
    return profile ? { ...profile, fullName: { ...profile.fullName } } : undefined;
  }

  /** Apply a validated patch; throws { code } ProfileErrorCode on bad input. */
  update(patientId: string, patch: ProfilePatch, now: Date = new Date()): PatientProfile {
    const current = this.profiles.get(patientId);
    if (!current) throw new PatientDomainError("not_found");
    const error = validateProfilePatch(patch, now);
    if (error) throw new PatientDomainError(error);
    const next: PatientProfile = { ...current, ...patch, patientId, fullName: patch.fullName ?? current.fullName };
    this.profiles.set(patientId, next);
    this.changed();
    return { ...next, fullName: { ...next.fullName } };
  }
}

export class PatientDomainError extends Error {
  readonly code: ProfileErrorCode | DocumentErrorCode | "not_owner" | "not_found";
  constructor(code: PatientDomainError["code"]) {
    super(code);
    this.name = "PatientDomainError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

export type DocumentKind = "lab" | "imaging" | "other";

export interface MedicalDocument {
  id: string;
  patientId: string;
  /** Optional link to one of the patient's appointments (a visit). */
  appointmentId?: string;
  kind: DocumentKind;
  name: string;
  mime: string;
  size: number;
  /** Demo storage: the file itself as a data URL. Phase 8: object storage. */
  dataUrl: string;
  uploadedAt: number;
}

/** Public metadata (never leak another patient's dataUrl — lists are owner-only anyway). */
export type DocumentMeta = Omit<MedicalDocument, "dataUrl">;

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_DOCUMENT_MIMES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;

export type DocumentErrorCode = "unsupported_type" | "file_too_large" | "empty_file" | "size_mismatch" | "data_url_mismatch";

export function validateDocument(input: { mime: string; size: number }): DocumentErrorCode | undefined {
  if (!input.size || input.size <= 0) return "empty_file";
  if (!(ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(input.mime)) return "unsupported_type";
  if (input.size > MAX_DOCUMENT_BYTES) return "file_too_large";
  return undefined;
}

/** Approximate decoded byte size of a base64 data URL payload. */
export function dataUrlByteSize(dataUrl: string): number {
  const base64 = dataUrl.split(",")[1] ?? "";
  return Math.floor((base64.length * 3) / 4);
}

let docCounter = 0;

export class MedicalDocumentStore {
  private documents: MedicalDocument[] = [];

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration path (Phase 8): load a row verbatim, exactly once per id. */
  restore(document: MedicalDocument): void {
    if (!this.documents.some((d) => d.id === document.id)) this.documents.push({ ...document });
  }

  add(input: Omit<MedicalDocument, "id" | "uploadedAt"> & { uploadedAt?: number }): MedicalDocument {
    const error = validateDocument(input);
    if (error) throw new PatientDomainError(error);
    if (!input.dataUrl.startsWith(`data:${input.mime};base64,`)) throw new PatientDomainError("data_url_mismatch");
    if (Math.abs(dataUrlByteSize(input.dataUrl) - input.size) > 1024) throw new PatientDomainError("size_mismatch");
    docCounter += 1;
    const document: MedicalDocument = {
      ...input,
      id: `doc-${Date.now().toString(36)}-${docCounter}`,
      uploadedAt: input.uploadedAt ?? Date.now(),
    };
    this.documents.push(document);
    this.changed();
    return document;
  }

  /** Seed path (skips payload cross-checks for the tiny seeded fixtures). */
  seed(document: MedicalDocument): void {
    if (!this.documents.some((d) => d.id === document.id)) this.documents.push(document);
  }

  listForPatient(patientId: string): MedicalDocument[] {
    return this.documents
      .filter((d) => d.patientId === patientId)
      .sort((a, b) => b.uploadedAt - a.uploadedAt)
      .map((d) => ({ ...d }));
  }

  listForAppointment(patientId: string, appointmentId: string): MedicalDocument[] {
    return this.listForPatient(patientId).filter((d) => d.appointmentId === appointmentId);
  }

  /** Delete a document the patient owns; throws not_found / not_owner. */
  remove(id: string, patientId: string): void {
    const document = this.documents.find((d) => d.id === id);
    if (!document) throw new PatientDomainError("not_found");
    if (document.patientId !== patientId) throw new PatientDomainError("not_owner");
    this.documents = this.documents.filter((d) => d.id !== id);
    this.changed();
  }
}

export function toDocumentMeta(document: MedicalDocument): DocumentMeta {
  const { dataUrl, ...meta } = document;
  void dataUrl; // intentionally stripped: payloads never leave in list responses
  return meta;
}

/* ------------------------------------------------------------------ */
/* Prescriptions / visit records                                       */
/* ------------------------------------------------------------------ */

export interface PrescriptionItem {
  name: LocalizedText;
  dosage: string;
  instructions: LocalizedText;
}

export interface Prescription {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  clinicId: string;
  items: PrescriptionItem[];
  notes: LocalizedText;
  issuedAt: number;
}

export class RecordStore {
  private prescriptions: Prescription[] = [];

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  seed(prescription: Prescription): void {
    if (!this.prescriptions.some((p) => p.id === prescription.id)) this.prescriptions.push(prescription);
  }

  add(prescription: Prescription): void {
    this.prescriptions.push(prescription);
    this.changed();
  }

  /** The prescription for one visit — only for the patient who owns it. */
  forAppointment(patientId: string, appointmentId: string): Prescription | undefined {
    return this.prescriptions.find((p) => p.appointmentId === appointmentId && p.patientId === patientId);
  }

  /**
   * The prescription for one visit, whoever asks — Phase 7's room
   * summary uses this AFTER its own party check has established that
   * the caller is the visit's patient or doctor. Never expose it
   * without that check.
   */
  byAppointment(appointmentId: string): Prescription | undefined {
    const found = this.prescriptions.find((p) => p.appointmentId === appointmentId);
    return found ? { ...found, items: found.items.map((i) => ({ ...i })) } : undefined;
  }

  listForPatient(patientId: string): Prescription[] {
    return this.prescriptions.filter((p) => p.patientId === patientId).map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })) }));
  }
}

/* ------------------------------------------------------------------ */
/* Notifications (persisted feed + pub/sub for SSE)                    */
/* ------------------------------------------------------------------ */

export type NotificationType =
  | "appointment_booked"
  | "appointment_cancelled"
  | "appointment_rescheduled"
  | "appointment_reminder"
  // Phase 5 producers: reception check-in and the doctor's visit wrap-up.
  | "appointment_checked_in"
  | "visit_completed"
  | "prescription_ready"
  // Phase 6 producers: the visit-fee payment lifecycle.
  | "payment_succeeded"
  | "payment_failed"
  | "payment_refunded"
  // Phase 7 producers: the telehealth visit room going live / ending.
  | "visit_started"
  | "visit_ended"
  // Phase 10 producer: a waitlisted slot opened up.
  | "waitlist_slot_open";

export interface PatientNotification {
  id: string;
  patientId: string;
  type: NotificationType;
  appointmentId?: string;
  title: LocalizedText;
  body: LocalizedText;
  read: boolean;
  createdAt: number;
}

type Listener = (notification: PatientNotification) => void;

let notificationCounter = 0;

export class NotificationStore {
  private notifications: PatientNotification[] = [];
  private listeners = new Map<string, Set<Listener>>();

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration path (Phase 8): load a row verbatim, exactly once per id. */
  restore(notification: PatientNotification): void {
    if (!this.notifications.some((n) => n.id === notification.id)) {
      this.notifications.push({ ...notification });
    }
  }

  add(input: Omit<PatientNotification, "id" | "read" | "createdAt"> & { createdAt?: number }): PatientNotification {
    notificationCounter += 1;
    const notification: PatientNotification = {
      ...input,
      id: `ntf-${Date.now().toString(36)}-${notificationCounter}`,
      read: false,
      createdAt: input.createdAt ?? Date.now(),
    };
    this.notifications.push(notification);
    this.changed();
    // Persist first, then push: subscribers get a live hint, the stored
    // record is what a reconnect replays.
    for (const listener of this.listeners.get(notification.patientId) ?? []) {
      try {
        listener(notification);
      } catch {
        // A broken subscriber must never break a producer.
      }
    }
    return notification;
  }

  /**
   * The feed, newest first, with duplicate next-appointment reminders
   * collapsed to the newest copy. Reminders are created on every feed
   * open / SSE connect and deduplicated against the serving instance's
   * memory only — on Vercel a stale instance can mint a second copy
   * of a reminder another instance already persisted (see
   * refreshNotificationsForPatient in server/db-sync, which stops
   * new copies). Until the duplicate rows are cleaned up in Neon,
   * the feed must still show each reminder once.
   */
  private deduped(patientId: string): PatientNotification[] {
    const seenReminders = new Set<string>();
    return this.notifications
      .filter((n) => n.patientId === patientId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .filter((n) => {
        if (n.type !== "appointment_reminder" || !n.appointmentId) return true;
        if (seenReminders.has(n.appointmentId)) return false;
        seenReminders.add(n.appointmentId);
        return true;
      });
  }

  listForPatient(patientId: string, limit = 50): PatientNotification[] {
    return this.deduped(patientId)
      .slice(0, limit)
      .map((n) => ({ ...n }));
  }

  countUnread(patientId: string): number {
    return this.deduped(patientId).filter((n) => !n.read).length;
  }

  hasReminderFor(patientId: string, appointmentId: string): boolean {
    return this.notifications.some(
      (n) => n.patientId === patientId && n.appointmentId === appointmentId && n.type === "appointment_reminder",
    );
  }

  /** Mark one notification (or all, when id is omitted) read. Owner-only. */
  markRead(patientId: string, id?: string): number {
    let changed = 0;
    for (const n of this.notifications) {
      if (n.patientId !== patientId) continue;
      if (id !== undefined && n.id !== id) continue;
      if (!n.read) {
        n.read = true;
        changed += 1;
      }
    }
    if (changed > 0) this.changed();
    return changed;
  }

  /** Subscribe to live pushes for one patient; returns an unsubscribe fn. */
  subscribe(patientId: string, listener: Listener): () => void {
    let set = this.listeners.get(patientId);
    if (!set) {
      set = new Set();
      this.listeners.set(patientId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(patientId);
    };
  }
}

/** Format one SSE frame (the stream route and its tests share this). */
export function formatSseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/*
 * Process-wide singletons (in-memory; Prisma/Neon replaces them in
 * Phase 8), pinned to `globalThis` so the RSC and route-handler module
 * layers of a Next.js production build share one instance per store
 * per process (see the note in lib/seed.ts).
 */
const patientGlobal = globalThis as unknown as {
  __medoraProfiles?: PatientProfileStore;
  __medoraDocuments?: MedicalDocumentStore;
  __medoraRecords?: RecordStore;
  __medoraNotifications?: NotificationStore;
};
export const profileStore: PatientProfileStore = (patientGlobal.__medoraProfiles ??= new PatientProfileStore());
export const documentStore: MedicalDocumentStore = (patientGlobal.__medoraDocuments ??= new MedicalDocumentStore());
export const recordStore: RecordStore = (patientGlobal.__medoraRecords ??= new RecordStore());
export const notificationStore: NotificationStore = (patientGlobal.__medoraNotifications ??= new NotificationStore());
