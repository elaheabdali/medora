import { aiSummaryStore, type AiVisitSummary } from "@/lib/ai";
import { appointmentStore, type Appointment } from "@/lib/booking";
import { dateKeyOf, parseDateKey, slotDateTime } from "@/lib/dates";
import {
  documentStore,
  notificationStore,
  profileStore,
  recordStore,
  type PatientNotification,
} from "@/lib/patient";
import { VISIT_APPOINTMENT_ID } from "@/lib/patient-seed";
import { paymentIntentStore, paymentLedger, type LedgerEntry, type PaymentIntent } from "@/lib/payments";
import { reviewStore, type DoctorReview } from "@/lib/reviews";
import { waitlistStore, type WaitlistEntry } from "@/lib/waitlist";
import {
  CLINICS,
  DOCTORS,
  setDirectoryOnWrite,
} from "@/lib/seed";
import type { Clinic, Doctor } from "@/lib/types";
import { subscriptionStore, type ClinicSubscription } from "@/lib/subscriptions";
import { USERS } from "@/lib/users";
import { visitRoomStore, type ChatMessage, type VisitRoom } from "@/lib/visit";
import {
  listOtpChallenges,
  restoreOtpChallenge,
  setOtpOnWrite,
} from "./auth";
import { getPrisma } from "./db";

/**
 * Neon persistence (Phase 8) — hydration + write-through.
 *
 * Why this shape: Medora's domain stores are synchronous, in-memory
 * and shared by 189 unit tests; a full async rewrite (the Qestino
 * Phase 7a route) would have touched every route, page and lib module
 * in one phase. Instead the database is the DURABLE store and the
 * in-memory stores are a per-process cache:
 *
 *  - At server startup (see src/instrumentation.ts) `initDb` loads
 *    every row from Neon into the singleton stores, so the app serves
 *    the seeded data from the database from its first request.
 *  - Every store mutation fires its `onWrite` hook (see the `changed`
 *    calls in lib/*), which upserts that store's rows back to Neon.
 *    Writes are serialised per table, fire-and-forget (a persist
 *    failure is logged, never fails the request — the in-memory state
 *    is still correct for this process), and `flushDbWrites()` lets
 *    the smoke checks await them. Routes whose success must mean
 *    "durable in Neon" (appointment create/cancel/reschedule/complete)
 *    use `flushDbWritesStrict()` instead: it throws when a persist
 *    fails, so the route answers 5xx rather than a success for a
 *    write that never landed.
 *  - With no DATABASE_URL nothing here runs: the app is exactly the
 *    in-memory app of Phases 1–7, and the build passes with no DB.
 *
 * Known trade-off (documented, demo scale): this is a single-process
 * cache, not per-request Prisma reads — a process only learns about
 * another process's writes when it restarts, EXCEPT where a
 * read-through exists: appointment reads on the slots, booking and
 * panel paths refresh the concerned rows from Neon first (see
 * refreshAppointmentsForDoctorDay / refreshAppointmentsForPatient),
 * notification reads refresh the patient's rows before the reminder
 * check (see refreshNotificationsForPatient), and payment intents
 * read through by authority. Other stores still diverge until
 * restart, and a crash between a fire-and-forget mutation and its
 * write-through can still lose that write (the appointment
 * mutations await flushDbWritesStrict instead, so their success
 * means durable). For a portfolio demo with one fra1 function region
 * that is the right trade-off; the schema already carries the
 * invariants (unique idempotency keys, the partial no-overlap
 * index) for a future per-request adapter.
 */

/* ------------------------------------------------------------------ */
/* Serialised, never-throwing persistence                              */
/* ------------------------------------------------------------------ */

const queues = new Map<string, Promise<void>>();

/**
 * Persist failures, per queue key, with a sequence number so a flush
 * can tell a failure that happened during its own await apart from an
 * older one (an old failure must not poison every later flush).
 */
const persistFailures = new Map<string, { seq: number; error: unknown }>();
let persistSeq = 0;

function enqueue(key: string, work: () => Promise<void>): void {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(work).catch((error: unknown) => {
    console.error(`[medora-db] persist ${key} failed:`, error);
    persistSeq += 1;
    persistFailures.set(key, { seq: persistSeq, error });
  });
  queues.set(key, next);
}

/** Await every persist queued so far (smoke checks / graceful tests). */
export async function flushDbWrites(): Promise<void> {
  await Promise.all([...queues.values()]);
}

/**
 * Like flushDbWrites, but a persist failure is a failure: throws the
 * first error recorded while awaiting, so a route whose success must
 * mean "durable in Neon" can answer 5xx instead of reporting success
 * for a write that never landed (the lost-booking case: POST
 * /api/appointments used to answer 201 after the in-memory book while
 * the Neon write-through was still fire-and-forget, so a booking
 * could live in one serverless instance's memory and vanish on
 * instance churn). Failures recorded before this call are not
 * re-thrown — only failures of the work this flush awaited.
 */
export async function flushDbWritesStrict(): Promise<void> {
  const before = new Map([...persistFailures.entries()].map(([key, failure]) => [key, failure.seq]));
  await Promise.all([...queues.values()]);
  for (const [key, failure] of persistFailures) {
    if ((before.get(key) ?? 0) < failure.seq) {
      throw failure.error instanceof Error ? failure.error : new Error(`[medora-db] persist ${key} failed`);
    }
  }
}

/**
 * Read-through for a payment intent by gateway authority.
 *
 * The in-memory intent store is a per-process cache: an instance that
 * hydrated before an intent was minted never sees it, so a pay page,
 * mock decision or callback served by a different serverless instance
 * than the one that created the intent would report the authority as
 * unknown. Neon is the durable record — on a cache miss, fetch the
 * row, restore it into the cache, and return it. Returns undefined
 * when no database is configured or no intent carries the authority.
 */
export async function findIntentByAuthority(authority: string): Promise<PaymentIntent | undefined> {
  const cached = paymentIntentStore.getByAuthority(authority);
  if (cached) return cached;
  const prisma = getPrisma();
  if (!prisma) return undefined;
  const row = await prisma.paymentIntent.findUnique({ where: { authority } });
  if (!row) return undefined;
  const intent = toIntent(row);
  paymentIntentStore.restore(intent);
  return intent;
}

/**
 * Read-through for appointments (the stale-instance half of the
 * Dec 9 losses, fixed the same way as the intent read-through
 * above).
 *
 * The appointment store is a per-process cache hydrated once at
 * boot: an instance that booted before a booking was made on another
 * instance never sees it, so the slots API reports the slot free,
 * the booking overlap check passes a taken slot, and the dashboard
 * count undercounts — until the next restart. Neon is the durable
 * record: before any availability or booking decision, merge the
 * durable rows for the doctor/day (or the patient) into the cache
 * via `AppointmentStore.refresh`, which only ever adds missing rows
 * or replaces a row with a newer durable copy. Returns silently
 * when no database is configured (memory-only mode: the cache is
 * the whole truth, there is nothing to refresh from).
 */
export async function refreshAppointmentsForDoctorDay(doctorId: string, dateKey: string): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.appointment.findMany({ where: { doctorId, dateKey } });
  for (const row of rows) appointmentStore.refresh(toAppointment(row));
}

/** Read-through for one patient's appointments (the panel list). */
export async function refreshAppointmentsForPatient(patientId: string): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.appointment.findMany({ where: { patientId } });
  for (const row of rows) appointmentStore.refresh(toAppointment(row));
}

/**
 * Read-through for a patient's notifications (the duplicate-reminder
 * half of the Dec 9 feed: the reminder is created on every feed open
 * / SSE connect and deduplicated against the serving instance's
 * memory only, so an instance that booted before another instance
 * minted the reminder mints a second copy with a new id). Neon is
 * the durable record: refresh the patient's rows into the cache
 * before the reminder check, so hasReminderFor sees a reminder
 * another instance already persisted. Returns silently when no
 * database is configured (memory-only mode: the cache is the whole
 * truth, there is nothing to refresh from).
 */
export async function refreshNotificationsForPatient(patientId: string): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.notification.findMany({ where: { patientId } });
  for (const row of rows) {
    notificationStore.restore({
      id: row.id,
      patientId: row.patientId,
      type: row.type as PatientNotification["type"],
      appointmentId: row.appointmentId ?? undefined,
      title: { fa: row.titleFa, en: row.titleEn },
      body: { fa: row.bodyFa, en: row.bodyEn },
      read: row.read,
      createdAt: Number(row.createdAt),
    });
  }
}

/**
 * Is this persist failure the durable no-overlap guard firing — a
 * second booking of a slot that is already taken in Neon? Prisma
 * reports the unique violation as P2002; the target names the index
 * columns (doctorId, dateKey, time) or the index itself. A P2002
 * with no target detail is treated as a conflict too: inside the
 * appointment write-through the no-overlap index is the only unique
 * constraint an upsert can trip (row ids are upsert keys, so they
 * never conflict). Anything else is not a slot conflict.
 */
export function isSlotTakenPersistError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, meta } = error as { code?: unknown; meta?: { target?: unknown } };
  if (code !== "P2002") return false;
  const target = meta?.target;
  if (target === undefined) return true;
  const text = Array.isArray(target) ? target.join(",") : String(target);
  return text.includes("doctorId") || text.includes("no_overlap");
}

/* ------------------------------------------------------------------ */
/* Row -> domain mapping (BigInt money <-> number at the boundary)     */
/* ------------------------------------------------------------------ */

function toClinic(row: {
  id: string;
  nameFa: string;
  nameEn: string;
  cityId: string;
  cityFa: string;
  cityEn: string;
  addressFa: string;
  addressEn: string;
  phone: string;
  rating: number;
  insurances: string[];
}): Clinic {
  return {
    id: row.id,
    name: { fa: row.nameFa, en: row.nameEn },
    cityId: row.cityId,
    city: { fa: row.cityFa, en: row.cityEn },
    address: { fa: row.addressFa, en: row.addressEn },
    phone: row.phone,
    rating: row.rating,
    insurances: [...row.insurances],
  };
}

function toDoctor(row: {
  id: string;
  nameFa: string;
  nameEn: string;
  specialtyId: string;
  clinicId: string;
  cityId: string;
  cityFa: string;
  cityEn: string;
  insurances: string[];
  visitTypes: string[];
  feeToman: bigint;
  experienceYears: number;
  bioFa: string;
  bioEn: string;
  photoUrl: string | null;
  active: boolean;
  weeklySchedule: unknown;
  bookedSeed: number;
}): Doctor {
  return {
    id: row.id,
    name: { fa: row.nameFa, en: row.nameEn },
    specialtyId: row.specialtyId,
    clinicId: row.clinicId,
    cityId: row.cityId,
    city: { fa: row.cityFa, en: row.cityEn },
    insurances: [...row.insurances],
    visitTypes: [...row.visitTypes] as Doctor["visitTypes"],
    feeToman: Number(row.feeToman),
    experienceYears: row.experienceYears,
    bio: { fa: row.bioFa, en: row.bioEn },
    photoUrl: row.photoUrl ?? undefined,
    weeklySchedule: row.weeklySchedule as Doctor["weeklySchedule"],
    bookedSeed: row.bookedSeed,
    active: row.active,
  };
}

function toAppointment(row: {
  id: string;
  patientId: string;
  doctorId: string;
  clinicId: string;
  dateKey: string;
  time: string;
  visitType: string;
  status: string;
  feeToman: bigint;
  paymentStatus: string;
  createdAt: bigint;
  updatedAt: bigint;
}): Appointment {
  return {
    id: row.id,
    patientId: row.patientId,
    doctorId: row.doctorId,
    clinicId: row.clinicId,
    dateKey: row.dateKey,
    time: row.time,
    visitType: row.visitType as Appointment["visitType"],
    status: row.status as Appointment["status"],
    feeToman: Number(row.feeToman),
    paymentStatus: row.paymentStatus as Appointment["paymentStatus"],
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
}

function toIntent(row: {
  id: string;
  authority: string | null;
  payUrl: string | null;
  provider: string;
  purpose: string;
  refId: string;
  clinicId: string;
  payerUserId: string;
  amount: bigint;
  locale: string;
  planId: string | null;
  quote: unknown;
  status: string;
  gatewayRefId: string | null;
  mockOutcome: string | null;
  createdAt: bigint;
  updatedAt: bigint;
}): PaymentIntent {
  return {
    id: row.id,
    authority: row.authority ?? "",
    payUrl: row.payUrl ?? undefined,
    provider: row.provider,
    purpose: row.purpose as PaymentIntent["purpose"],
    refId: row.refId,
    clinicId: row.clinicId,
    payerUserId: row.payerUserId,
    amount: Number(row.amount),
    locale: row.locale,
    planId: row.planId ?? undefined,
    quote: (row.quote as PaymentIntent["quote"]) ?? undefined,
    status: row.status as PaymentIntent["status"],
    gatewayRefId: row.gatewayRefId ?? undefined,
    mockOutcome: (row.mockOutcome as PaymentIntent["mockOutcome"]) ?? undefined,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
}

function toLedgerEntry(row: {
  id: string;
  kind: string;
  clinicId: string;
  refId: string;
  patientId: string | null;
  amount: bigint;
  status: string;
  authority: string | null;
  gatewayRef: string | null;
  memo: string | null;
  idempotencyKey: string;
  createdAt: bigint;
}): LedgerEntry {
  return {
    id: row.id,
    kind: row.kind as LedgerEntry["kind"],
    clinicId: row.clinicId,
    refId: row.refId,
    patientId: row.patientId ?? undefined,
    amount: Number(row.amount),
    status: row.status as LedgerEntry["status"],
    authority: row.authority ?? undefined,
    gatewayRef: row.gatewayRef ?? undefined,
    memo: row.memo ?? undefined,
    idempotencyKey: row.idempotencyKey,
    createdAt: Number(row.createdAt),
  };
}

function toSubscription(row: {
  id: string;
  clinicId: string;
  planId: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  autoRenew: boolean;
  lastPricePaid: bigint;
  lastIntentId: string | null;
}): ClinicSubscription {
  return {
    id: row.id,
    clinicId: row.clinicId,
    planId: row.planId,
    status: row.status as ClinicSubscription["status"],
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    autoRenew: row.autoRenew,
    lastPricePaid: Number(row.lastPricePaid),
    lastIntentId: row.lastIntentId ?? undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Persisters (domain -> Neon, whole-table upserts)                    */
/* ------------------------------------------------------------------ */

function persistDirectory(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("directory", async () => {
    for (const clinic of CLINICS) {
      await prisma.clinic.upsert({
        where: { id: clinic.id },
        update: {
          nameFa: clinic.name.fa,
          nameEn: clinic.name.en,
          cityId: clinic.cityId,
          cityFa: clinic.city.fa,
          cityEn: clinic.city.en,
          addressFa: clinic.address.fa,
          addressEn: clinic.address.en,
          phone: clinic.phone,
          rating: clinic.rating,
          insurances: clinic.insurances,
        },
        create: {
          id: clinic.id,
          nameFa: clinic.name.fa,
          nameEn: clinic.name.en,
          cityId: clinic.cityId,
          cityFa: clinic.city.fa,
          cityEn: clinic.city.en,
          addressFa: clinic.address.fa,
          addressEn: clinic.address.en,
          phone: clinic.phone,
          rating: clinic.rating,
          insurances: clinic.insurances,
        },
      });
    }
    // The Doctor.rating / reviewsCount columns are vestigial (the UI
    // reads real review rows — see lib/reviews.ts). They stay NOT NULL
    // in the schema, so the flush writes zeros and never displays them.
    for (const doctor of DOCTORS) {
      await prisma.doctor.upsert({
        where: { id: doctor.id },
        update: {
          nameFa: doctor.name.fa,
          nameEn: doctor.name.en,
          specialtyId: doctor.specialtyId,
          clinicId: doctor.clinicId,
          cityId: doctor.cityId,
          cityFa: doctor.city.fa,
          cityEn: doctor.city.en,
          insurances: doctor.insurances,
          visitTypes: doctor.visitTypes,
          rating: 0,
          reviewsCount: 0,
          feeToman: BigInt(doctor.feeToman),
          experienceYears: doctor.experienceYears,
          bioFa: doctor.bio.fa,
          bioEn: doctor.bio.en,
          photoUrl: doctor.photoUrl ?? null,
          active: doctor.active !== false,
          weeklySchedule: doctor.weeklySchedule as unknown as object,
          bookedSeed: doctor.bookedSeed,
        },
        create: {
          id: doctor.id,
          nameFa: doctor.name.fa,
          nameEn: doctor.name.en,
          specialtyId: doctor.specialtyId,
          clinicId: doctor.clinicId,
          cityId: doctor.cityId,
          cityFa: doctor.city.fa,
          cityEn: doctor.city.en,
          insurances: doctor.insurances,
          visitTypes: doctor.visitTypes,
          rating: 0,
          reviewsCount: 0,
          feeToman: BigInt(doctor.feeToman),
          experienceYears: doctor.experienceYears,
          bioFa: doctor.bio.fa,
          bioEn: doctor.bio.en,
          photoUrl: doctor.photoUrl ?? null,
          active: doctor.active !== false,
          weeklySchedule: doctor.weeklySchedule as unknown as object,
          bookedSeed: doctor.bookedSeed,
        },
      });
    }
  });
}

function persistAppointments(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("appointments", async () => {
    for (const a of appointmentStore.all()) {
      await prisma.appointment.upsert({
        where: { id: a.id },
        update: {
          patientId: a.patientId,
          doctorId: a.doctorId,
          clinicId: a.clinicId,
          dateKey: a.dateKey,
          time: a.time,
          visitType: a.visitType,
          status: a.status,
          feeToman: BigInt(a.feeToman),
          paymentStatus: a.paymentStatus,
          updatedAt: BigInt(a.updatedAt),
        },
        create: {
          id: a.id,
          patientId: a.patientId,
          doctorId: a.doctorId,
          clinicId: a.clinicId,
          dateKey: a.dateKey,
          time: a.time,
          visitType: a.visitType,
          status: a.status,
          feeToman: BigInt(a.feeToman),
          paymentStatus: a.paymentStatus,
          createdAt: BigInt(a.createdAt),
          updatedAt: BigInt(a.updatedAt),
        },
      });
    }
  });
}

function persistIntents(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("intents", async () => {
    for (const intent of paymentIntentStore.all()) {
      await prisma.paymentIntent.upsert({
        where: { id: intent.id },
        update: {
          authority: intent.authority === "" ? null : intent.authority,
          payUrl: intent.payUrl ?? null,
          provider: intent.provider,
          purpose: intent.purpose,
          refId: intent.refId,
          clinicId: intent.clinicId,
          payerUserId: intent.payerUserId,
          amount: BigInt(intent.amount),
          locale: intent.locale,
          planId: intent.planId ?? null,
          quote: (intent.quote as unknown as object) ?? null,
          status: intent.status,
          gatewayRefId: intent.gatewayRefId ?? null,
          mockOutcome: intent.mockOutcome ?? null,
          updatedAt: BigInt(intent.updatedAt),
        },
        create: {
          id: intent.id,
          authority: intent.authority === "" ? null : intent.authority,
          payUrl: intent.payUrl ?? null,
          provider: intent.provider,
          purpose: intent.purpose,
          refId: intent.refId,
          clinicId: intent.clinicId,
          payerUserId: intent.payerUserId,
          amount: BigInt(intent.amount),
          locale: intent.locale,
          planId: intent.planId ?? null,
          quote: (intent.quote as unknown as object) ?? null,
          status: intent.status,
          gatewayRefId: intent.gatewayRefId ?? null,
          mockOutcome: intent.mockOutcome ?? null,
          createdAt: BigInt(intent.createdAt),
          updatedAt: BigInt(intent.updatedAt),
        },
      });
    }
  });
}

function persistLedger(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("ledger", async () => {
    for (const entry of paymentLedger.all()) {
      await prisma.ledgerEntry.upsert({
        where: { idempotencyKey: entry.idempotencyKey },
        update: {},
        create: {
          id: entry.id,
          kind: entry.kind,
          clinicId: entry.clinicId,
          refId: entry.refId,
          patientId: entry.patientId ?? null,
          amount: BigInt(entry.amount),
          status: entry.status,
          authority: entry.authority ?? null,
          gatewayRef: entry.gatewayRef ?? null,
          memo: entry.memo ?? null,
          idempotencyKey: entry.idempotencyKey,
          createdAt: BigInt(entry.createdAt),
        },
      });
    }
  });
}

function persistSubscriptions(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("subscriptions", async () => {
    for (const sub of subscriptionStore.all()) {
      await prisma.clinicSubscription.upsert({
        where: { clinicId: sub.clinicId },
        update: {
          planId: sub.planId,
          status: sub.status,
          periodStart: sub.periodStart,
          periodEnd: sub.periodEnd,
          autoRenew: sub.autoRenew,
          lastPricePaid: BigInt(sub.lastPricePaid),
          lastIntentId: sub.lastIntentId ?? null,
        },
        create: {
          id: sub.id,
          clinicId: sub.clinicId,
          planId: sub.planId,
          status: sub.status,
          periodStart: sub.periodStart,
          periodEnd: sub.periodEnd,
          autoRenew: sub.autoRenew,
          lastPricePaid: BigInt(sub.lastPricePaid),
          lastIntentId: sub.lastIntentId ?? null,
        },
      });
    }
  });
}

function persistPatient(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("patient", async () => {
    const profile = profileStore.get("u_patient");
    if (profile) {
      await prisma.patientProfile.upsert({
        where: { patientId: profile.patientId },
        update: {
          fullNameFa: profile.fullName.fa,
          fullNameEn: profile.fullName.en,
          nationalCode: profile.nationalCode || null,
          birthDate: profile.birthDate || null,
          gender: profile.gender || null,
          bloodType: profile.bloodType || null,
          allergies: profile.allergies || null,
          medicalNotes: profile.medicalNotes || null,
        },
        create: {
          patientId: profile.patientId,
          fullNameFa: profile.fullName.fa,
          fullNameEn: profile.fullName.en,
          nationalCode: profile.nationalCode || null,
          birthDate: profile.birthDate || null,
          gender: profile.gender || null,
          bloodType: profile.bloodType || null,
          allergies: profile.allergies || null,
          medicalNotes: profile.medicalNotes || null,
        },
      });
    }
    for (const doc of documentStore.listForPatient("u_patient")) {
      await prisma.medicalDocument.upsert({
        where: { id: doc.id },
        update: {
          patientId: doc.patientId,
          kind: doc.kind,
          name: doc.name,
          mime: doc.mime,
          size: doc.size,
          dataUrl: doc.dataUrl,
          appointmentId: doc.appointmentId ?? null,
          uploadedAt: BigInt(doc.uploadedAt),
        },
        create: {
          id: doc.id,
          patientId: doc.patientId,
          kind: doc.kind,
          name: doc.name,
          mime: doc.mime,
          size: doc.size,
          dataUrl: doc.dataUrl,
          appointmentId: doc.appointmentId ?? null,
          uploadedAt: BigInt(doc.uploadedAt),
        },
      });
    }
    for (const rx of recordStore.listForPatient("u_patient")) {
      await prisma.prescription.upsert({
        where: { id: rx.id },
        update: {
          appointmentId: rx.appointmentId,
          patientId: rx.patientId,
          doctorId: rx.doctorId,
          clinicId: rx.clinicId,
          items: rx.items as unknown as object,
          notesFa: rx.notes.fa,
          notesEn: rx.notes.en,
          issuedAt: BigInt(rx.issuedAt),
        },
        create: {
          id: rx.id,
          appointmentId: rx.appointmentId,
          patientId: rx.patientId,
          doctorId: rx.doctorId,
          clinicId: rx.clinicId,
          items: rx.items as unknown as object,
          notesFa: rx.notes.fa,
          notesEn: rx.notes.en,
          issuedAt: BigInt(rx.issuedAt),
        },
      });
    }
    for (const n of notificationStore.listForPatient("u_patient", 200)) {
      await prisma.notification.upsert({
        where: { id: n.id },
        update: { read: n.read },
        create: {
          id: n.id,
          patientId: n.patientId,
          type: n.type,
          appointmentId: n.appointmentId ?? null,
          titleFa: n.title.fa,
          titleEn: n.title.en,
          bodyFa: n.body.fa,
          bodyEn: n.body.en,
          read: n.read,
          createdAt: BigInt(n.createdAt),
        },
      });
    }
    // Phase 9: the AI visit summaries for the demo patient, same
    // upsert shape as the prescriptions above them.
    for (const s of aiSummaryStore.listForPatient("u_patient")) {
      await prisma.aiVisitSummary.upsert({
        where: { id: s.id },
        update: {
          appointmentId: s.appointmentId,
          patientId: s.patientId,
          doctorId: s.doctorId,
          clinicId: s.clinicId,
          complaintFa: s.content.chiefComplaint.fa,
          complaintEn: s.content.chiefComplaint.en,
          findingsFa: s.content.findings.fa,
          findingsEn: s.content.findings.en,
          recommendationsFa: s.content.recommendations.fa,
          recommendationsEn: s.content.recommendations.en,
          prescriptionFa: s.content.prescriptionNote?.fa ?? null,
          prescriptionEn: s.content.prescriptionNote?.en ?? null,
          provider: s.provider,
          createdAt: BigInt(s.createdAt),
        },
        create: {
          id: s.id,
          appointmentId: s.appointmentId,
          patientId: s.patientId,
          doctorId: s.doctorId,
          clinicId: s.clinicId,
          complaintFa: s.content.chiefComplaint.fa,
          complaintEn: s.content.chiefComplaint.en,
          findingsFa: s.content.findings.fa,
          findingsEn: s.content.findings.en,
          recommendationsFa: s.content.recommendations.fa,
          recommendationsEn: s.content.recommendations.en,
          prescriptionFa: s.content.prescriptionNote?.fa ?? null,
          prescriptionEn: s.content.prescriptionNote?.en ?? null,
          provider: s.provider,
          createdAt: BigInt(s.createdAt),
        },
      });
    }
  });
}

function persistVisits(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("visits", async () => {
    for (const room of visitRoomStore.all()) {
      await prisma.visitRoom.upsert({
        where: { appointmentId: room.appointmentId },
        update: {
          status: room.status,
          patientPresent: room.patientPresent,
          doctorPresent: room.doctorPresent,
          patientJoinedAt: room.patientJoinedAt !== undefined ? BigInt(room.patientJoinedAt) : null,
          doctorJoinedAt: room.doctorJoinedAt !== undefined ? BigInt(room.doctorJoinedAt) : null,
          liveAt: room.liveAt !== undefined ? BigInt(room.liveAt) : null,
          endedAt: room.endedAt !== undefined ? BigInt(room.endedAt) : null,
        },
        create: {
          appointmentId: room.appointmentId,
          status: room.status,
          patientPresent: room.patientPresent,
          doctorPresent: room.doctorPresent,
          patientJoinedAt: room.patientJoinedAt !== undefined ? BigInt(room.patientJoinedAt) : null,
          doctorJoinedAt: room.doctorJoinedAt !== undefined ? BigInt(room.doctorJoinedAt) : null,
          liveAt: room.liveAt !== undefined ? BigInt(room.liveAt) : null,
          endedAt: room.endedAt !== undefined ? BigInt(room.endedAt) : null,
        },
      });
      for (const message of room.messages) {
        await prisma.chatMessage.upsert({
          where: { id: message.id },
          update: {},
          create: {
            id: message.id,
            appointmentId: message.appointmentId,
            senderId: message.senderId,
            senderRole: message.senderRole,
            text: message.text,
            createdAt: BigInt(message.createdAt),
          },
        });
      }
    }
  });
}

function persistOtp(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("otp", async () => {
    const now = Date.now();
    for (const { phone, record } of listOtpChallenges()) {
      if (record.expiresAt <= now) {
        await prisma.otpChallenge.deleteMany({ where: { phone } });
        continue;
      }
      await prisma.otpChallenge.upsert({
        where: { phone },
        update: { codeHash: record.codeHash, expiresAt: BigInt(record.expiresAt), attempts: record.attempts },
        create: { phone, codeHash: record.codeHash, expiresAt: BigInt(record.expiresAt), attempts: record.attempts },
      });
    }
  });
}

/** Phase 10: verified doctor reviews (whole-table upserts). */
function persistReviews(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("reviews", async () => {
    for (const review of reviewStore.all()) {
      await prisma.doctorReview.upsert({
        where: { appointmentId: review.appointmentId },
        update: { rating: review.rating, comment: review.comment },
        create: {
          id: review.id,
          doctorId: review.doctorId,
          patientId: review.patientId,
          appointmentId: review.appointmentId,
          rating: review.rating,
          comment: review.comment,
          createdAt: BigInt(review.createdAt),
        },
      });
    }
  });
}

/** Phase 10: waitlist entries (whole-table upserts; status changes persist too). */
function persistWaitlist(): void {
  const prisma = getPrisma();
  if (!prisma) return;
  enqueue("waitlist", async () => {
    for (const entry of waitlistStore.all()) {
      await prisma.waitlistEntry.upsert({
        where: { id: entry.id },
        update: { status: entry.status, notifiedAt: entry.notifiedAt !== undefined ? BigInt(entry.notifiedAt) : null },
        create: {
          id: entry.id,
          doctorId: entry.doctorId,
          dateKey: entry.dateKey,
          patientId: entry.patientId,
          status: entry.status,
          createdAt: BigInt(entry.createdAt),
          notifiedAt: entry.notifiedAt !== undefined ? BigInt(entry.notifiedAt) : null,
        },
      });
    }
  });
}

/* ------------------------------------------------------------------ */
/* Hydration + hook registration                                       */
/* ------------------------------------------------------------------ */

let initPromise: Promise<void> | undefined;

/**
 * Load every row from Neon into the singleton stores, then register
 * the write-through hooks. Safe to call repeatedly (second call
 * returns the first call's promise). No-op without DATABASE_URL.
 *
 * The seeded imminent visit (appt-seed-visit) is date-derived: a row
 * whose slot is already past is dropped from the database, so the
 * app's own ensureVisitSeed() recreates it fresh on next use (and
 * the write-through persists the fresh row).
 */
export function initDb(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const prisma = getPrisma();
    if (!prisma) return;
    try {
      const now = new Date();

      const [dbClinics, dbDoctors] = await Promise.all([prisma.clinic.findMany(), prisma.doctor.findMany()]);
      if (dbClinics.length > 0) {
        CLINICS.length = 0;
        CLINICS.push(...dbClinics.map(toClinic));
      }
      if (dbDoctors.length > 0) {
        DOCTORS.length = 0;
        DOCTORS.push(...dbDoctors.map(toDoctor));
      }
      // Users are static seed data (lib/users.ts); the table is the
      // durable copy — upsert the seed rows so the DB stays the source
      // of truth for the demo accounts.
      for (const user of USERS) {
        await prisma.user.upsert({
          where: { id: user.id },
          update: {},
          create: {
            id: user.id,
            phone: user.phone,
            role: user.role,
            nameFa: user.name.fa,
            nameEn: user.name.en,
            clinicId: user.clinicId ?? null,
            doctorId: user.doctorId ?? null,
          },
        });
      }

      for (const row of await prisma.appointment.findMany()) {
        const appointment = toAppointment(row);
        if (appointment.id === VISIT_APPOINTMENT_ID) {
          const day = parseDateKey(appointment.dateKey);
          if (!day || slotDateTime(day, appointment.time) <= now) {
            // Stale demo visit: drop it; ensureVisitSeed recreates it.
            await prisma.appointment.delete({ where: { id: appointment.id } });
            continue;
          }
        }
        appointmentStore.insertSeeded(appointment);
      }
      for (const row of await prisma.paymentIntent.findMany()) {
        paymentIntentStore.restore(toIntent(row));
      }
      for (const row of await prisma.ledgerEntry.findMany()) {
        paymentLedger.restore(toLedgerEntry(row));
      }
      for (const row of await prisma.clinicSubscription.findMany()) {
        subscriptionStore.save(toSubscription(row));
      }
      for (const row of await prisma.patientProfile.findMany()) {
        profileStore.seed({
          patientId: row.patientId,
          fullName: { fa: row.fullNameFa, en: row.fullNameEn },
          nationalCode: row.nationalCode ?? "",
          birthDate: row.birthDate ?? "",
          gender: (row.gender as "female" | "male" | "other" | "") ?? "",
          bloodType: (row.bloodType as never) ?? "",
          allergies: row.allergies ?? "",
          medicalNotes: row.medicalNotes ?? "",
        });
      }
      for (const row of await prisma.medicalDocument.findMany()) {
        documentStore.restore({
          id: row.id,
          patientId: row.patientId,
          kind: row.kind as "lab" | "imaging" | "other",
          name: row.name,
          mime: row.mime,
          size: row.size,
          dataUrl: row.dataUrl,
          appointmentId: row.appointmentId ?? undefined,
          uploadedAt: Number(row.uploadedAt),
        });
      }
      for (const row of await prisma.prescription.findMany()) {
        recordStore.seed({
          id: row.id,
          appointmentId: row.appointmentId,
          patientId: row.patientId,
          doctorId: row.doctorId,
          clinicId: row.clinicId,
          items: row.items as never,
          notes: { fa: row.notesFa, en: row.notesEn },
          issuedAt: Number(row.issuedAt),
        });
      }
      for (const row of await prisma.aiVisitSummary.findMany()) {
        const summary: AiVisitSummary = {
          id: row.id,
          appointmentId: row.appointmentId,
          patientId: row.patientId,
          doctorId: row.doctorId,
          clinicId: row.clinicId,
          content: {
            chiefComplaint: { fa: row.complaintFa, en: row.complaintEn },
            findings: { fa: row.findingsFa, en: row.findingsEn },
            recommendations: { fa: row.recommendationsFa, en: row.recommendationsEn },
            prescriptionNote:
              row.prescriptionFa !== null && row.prescriptionEn !== null
                ? { fa: row.prescriptionFa, en: row.prescriptionEn }
                : null,
          },
          provider: "demo",
          createdAt: Number(row.createdAt),
        };
        aiSummaryStore.restore(summary);
      }
      const [dbNotifications, dbRooms, dbMessages, dbOtp, dbReviews, dbWaitlist] = await Promise.all([
        prisma.notification.findMany(),
        prisma.visitRoom.findMany(),
        prisma.chatMessage.findMany({ orderBy: { createdAt: "asc" } }),
        prisma.otpChallenge.findMany(),
        prisma.doctorReview.findMany(),
        prisma.waitlistEntry.findMany(),
      ]);
      // Phase 10: verified reviews and waitlist entries back into the cache.
      for (const row of dbReviews) {
        const review: DoctorReview = {
          id: row.id,
          doctorId: row.doctorId,
          patientId: row.patientId,
          appointmentId: row.appointmentId,
          rating: row.rating,
          comment: row.comment,
          createdAt: Number(row.createdAt),
        };
        reviewStore.restore(review);
      }
      for (const row of dbWaitlist) {
        const entry: WaitlistEntry = {
          id: row.id,
          doctorId: row.doctorId,
          dateKey: row.dateKey,
          patientId: row.patientId,
          status: row.status as WaitlistEntry["status"],
          createdAt: Number(row.createdAt),
          notifiedAt: row.notifiedAt !== null ? Number(row.notifiedAt) : undefined,
        };
        waitlistStore.restore(entry);
      }
      for (const row of dbNotifications) {
        const notification: PatientNotification = {
          id: row.id,
          patientId: row.patientId,
          type: row.type as PatientNotification["type"],
          appointmentId: row.appointmentId ?? undefined,
          title: { fa: row.titleFa, en: row.titleEn },
          body: { fa: row.bodyFa, en: row.bodyEn },
          read: row.read,
          createdAt: Number(row.createdAt),
        };
        notificationStore.restore(notification);
      }
      const messagesByRoom = new Map<string, ChatMessage[]>();
      for (const row of dbMessages) {
        const message: ChatMessage = {
          id: row.id,
          appointmentId: row.appointmentId,
          senderId: row.senderId,
          senderRole: row.senderRole as ChatMessage["senderRole"],
          text: row.text,
          createdAt: Number(row.createdAt),
        };
        const list = messagesByRoom.get(row.appointmentId) ?? [];
        list.push(message);
        messagesByRoom.set(row.appointmentId, list);
      }
      for (const row of dbRooms) {
        const room: VisitRoom = {
          appointmentId: row.appointmentId,
          status: row.status as VisitRoom["status"],
          patientPresent: row.patientPresent,
          doctorPresent: row.doctorPresent,
          patientJoinedAt: row.patientJoinedAt !== null ? Number(row.patientJoinedAt) : undefined,
          doctorJoinedAt: row.doctorJoinedAt !== null ? Number(row.doctorJoinedAt) : undefined,
          liveAt: row.liveAt !== null ? Number(row.liveAt) : undefined,
          endedAt: row.endedAt !== null ? Number(row.endedAt) : undefined,
          messages: messagesByRoom.get(row.appointmentId) ?? [],
        };
        visitRoomStore.restore(room);
      }
      for (const row of dbOtp) {
        if (Number(row.expiresAt) > now.getTime()) {
          restoreOtpChallenge(row.phone, {
            codeHash: row.codeHash,
            expiresAt: Number(row.expiresAt),
            attempts: row.attempts,
          });
        }
      }

      // Hooks AFTER hydration, so loading never triggers a persist.
      setDirectoryOnWrite(persistDirectory);
      appointmentStore.onWrite = persistAppointments;
      paymentIntentStore.onWrite = persistIntents;
      paymentLedger.onWrite = persistLedger;
      subscriptionStore.onWrite = persistSubscriptions;
      profileStore.onWrite = persistPatient;
      documentStore.onWrite = persistPatient;
      recordStore.onWrite = persistPatient;
      aiSummaryStore.onWrite = persistPatient;
      notificationStore.onWrite = persistPatient;
      visitRoomStore.onWrite = persistVisits;
      reviewStore.onWrite = persistReviews;
      waitlistStore.onWrite = persistWaitlist;
      setOtpOnWrite(persistOtp);

      // First boot against an empty database: the in-memory seed data
      // is the source — persist it once so the DB is populated even
      // without running prisma/seed.ts.
      if (dbClinics.length === 0) persistDirectory();

      console.log(
        `[medora-db] hydrated from Neon: ${CLINICS.length} clinics, ${DOCTORS.length} doctors, ` +
          `${appointmentStore.all().length} appointments, ${paymentLedger.all().length} ledger entries, ` +
          `${dateKeyOf(now)}`,
      );
    } catch (error) {
      // A DB outage must never take the app down: log and keep serving
      // from memory. The next restart retries hydration.
      console.error("[medora-db] hydration failed, continuing in memory-only mode:", error);
    }
  })();
  return initPromise;
}
