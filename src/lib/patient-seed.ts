import { appointmentStore, type Appointment } from "./booking";
import { addDays, clinicWeekday, dateKeyOf, slotDateTime, timeKeyOf } from "./dates";
import {
  documentStore,
  notificationStore,
  profileStore,
  recordStore,
  upcomingAppointments,
  VISIT_APPOINTMENT_ID,
  type PatientNotification,
} from "./patient";
import { getDoctor } from "./seed";
import { findUserById } from "./users";

/**
 * Phase 4 demo seeding + notification producers.
 *
 * The demo patient's history is REAL data in the real stores — two past
 * appointments inserted into the same AppointmentStore the booking
 * engine uses (via its seed-only insert, because `book()` rightly
 * refuses the past), with prescriptions and one document attached.
 * Everything here is idempotent: routes and pages may call
 * ensurePatientSeed() on every request; each record is created once.
 *
 * Dates are derived from "now" (the most recent working day for each
 * doctor inside the last month), so the history is always in the past
 * and always on a day/slot the doctor genuinely works — the same
 * derivation rules as live booking.
 */

export const DEMO_PATIENT_ID = "u_patient";
export const HISTORY_APPOINTMENT_IDS = ["appt-seed-history-1", "appt-seed-history-2"] as const;
/**
 * Phase 7: the always-joinable imminent online visit (see below).
 * The id lives in lib/patient.ts (the upcoming filter needs it);
 * re-exported here so the existing import sites keep working.
 */
export { VISIT_APPOINTMENT_ID };

/** Most recent past working slot for a doctor within `withinDays`. */
function recentPastSlot(doctorId: string, withinDays: number, now: Date): { dateKey: string; time: string } | undefined {
  const doctor = getDoctor(doctorId);
  if (!doctor) return undefined;
  for (let back = 1; back <= withinDays; back++) {
    const day = addDays(now, -back);
    const schedule = doctor.weeklySchedule.find((s) => s.weekday === clinicWeekday(day));
    if (!schedule || schedule.slots.length === 0) continue;
    const time = schedule.slots[0];
    if (slotDateTime(day, time) < now) return { dateKey: dateKeyOf(day), time };
  }
  return undefined;
}

function seedProfile(): void {
  const user = findUserById(DEMO_PATIENT_ID);
  if (!user) return;
  profileStore.seed({
    patientId: DEMO_PATIENT_ID,
    fullName: user.name,
    // Checksum-valid demo national code (validated by the same
    // algorithm the profile API enforces).
    nationalCode: "0012345679",
    birthDate: "1994-05-17",
    gender: "female",
    bloodType: "O+",
    allergies: "Penicillin",
    medicalNotes: "",
  });
}

function seedHistory(now: Date): Appointment[] {
  const created: Appointment[] = [];
  const plan: { id: string; doctorId: string; withinDays: number; visitType: Appointment["visitType"] }[] = [
    { id: HISTORY_APPOINTMENT_IDS[0], doctorId: "dr-sara-mohammadi", withinDays: 30, visitType: "in-person" },
    { id: HISTORY_APPOINTMENT_IDS[1], doctorId: "dr-niloofar-rahimi", withinDays: 14, visitType: "online" },
  ];
  for (const item of plan) {
    const existing = appointmentStore.getById(item.id);
    if (existing) {
      created.push(existing);
      continue;
    }
    const doctor = getDoctor(item.doctorId);
    const slot = recentPastSlot(item.doctorId, item.withinDays, now);
    if (!doctor || !slot) continue;
    const appointment: Appointment = {
      id: item.id,
      patientId: DEMO_PATIENT_ID,
      doctorId: item.doctorId,
      clinicId: doctor.clinicId,
      dateKey: slot.dateKey,
      time: slot.time,
      visitType: item.visitType,
      status: "completed",
      // Phase 6: these visits happened and were paid at the clinic —
      // the fee snapshot and paid state keep the record consistent.
      feeToman: doctor.feeToman,
      paymentStatus: "paid",
      createdAt: now.getTime(),
      updatedAt: now.getTime(),
    };
    appointmentStore.insertSeeded(appointment);
    created.push(appointment);
  }
  return created;
}

function seedRecords(history: Appointment[], now: Date): void {
  const [first, second] = history;
  if (first) {
    recordStore.seed({
      id: "rx-seed-1",
      appointmentId: first.id,
      patientId: DEMO_PATIENT_ID,
      doctorId: first.doctorId,
      clinicId: first.clinicId,
      items: [
        {
          name: { fa: "آتورواستاتین", en: "Atorvastatin" },
          dosage: "20 mg",
          instructions: { fa: "شبی یک قرص، بعد از شام", en: "One tablet nightly, after dinner" },
        },
        {
          name: { fa: "متوپرولول", en: "Metoprolol" },
          dosage: "50 mg",
          instructions: { fa: "صبح و شب، هر بار نصف قرص", en: "Half a tablet, morning and night" },
        },
      ],
      notes: {
        fa: "فشار خون در ویزیت کنترل شد؛ آزمایش چربی خون سه ماه دیگر تکرار شود.",
        en: "Blood pressure was controlled at this visit; repeat the lipid panel in three months.",
      },
      issuedAt: now.getTime(),
    });
  }
  if (second) {
    recordStore.seed({
      id: "rx-seed-2",
      appointmentId: second.id,
      patientId: DEMO_PATIENT_ID,
      doctorId: second.doctorId,
      clinicId: second.clinicId,
      items: [
        {
          name: { fa: "ویتامین D3", en: "Vitamin D3" },
          dosage: "50000 IU",
          instructions: { fa: "هفته‌ای یک کپسول، همراه غذا", en: "One capsule weekly, with food" },
        },
      ],
      notes: {
        fa: "کمبود ویتامین D خفیف است؛ بعد از هشت هفته سطح آن دوباره بررسی شود.",
        en: "Mild vitamin D deficiency; recheck the level after eight weeks.",
      },
      issuedAt: now.getTime(),
    });
    // One seeded document attached to this visit (a small lab-result PDF
    // fixture, stored as a data URL like uploads are in this phase).
    const pdfText = "%PDF-1.4\n% Medora seeded lab result fixture\n";
    const dataUrl = `data:application/pdf;base64,${Buffer.from(pdfText).toString("base64")}`;
    documentStore.seed({
      id: "doc-seed-1",
      patientId: DEMO_PATIENT_ID,
      appointmentId: second.id,
      kind: "lab",
      name: "lab-result-vitamin-d.pdf",
      mime: "application/pdf",
      size: Buffer.byteLength(pdfText),
      dataUrl,
      uploadedAt: now.getTime(),
    });
  }
}

/**
 * Phase 7 demo seed: an ONLINE appointment for the demo patient with
 * the demo doctor (Dr. Sara Mohammadi) starting a few minutes from the
 * first seed, so the visit room is always inside its join window in
 * the demo (a real booking's room opens 15 minutes before its slot —
 * the seeded history shows the record side, this one shows the room).
 * The start time is placed at minute :07/:37 past the half hour —
 * never a real schedule slot (slots align to :00/:30), so the seeded
 * visit can never collide with a bookable slot in takenSlotKeys — and
 * always 5–14 minutes ahead, so the room (which opens 15 minutes
 * before its slot) is inside its join window from the moment the
 * server starts. The plain next-grid-slot alignment could land up to
 * ~30 minutes out, leaving the room "not yet open" when the E2E visit
 * test reaches it — a timing flake, fixed here in Phase 8.
 */
/**
 * Seed the imminent online visit on demand. Deliberately NOT part of
 * ensurePatientSeed: the visit seed is an upcoming appointment, and
 * folding it into the general seed would change what "the patient's
 * next appointment" means for the Phase 4 reminder logic. The visit
 * entry points (room routes, both panels) call this instead.
 */
export function ensureVisitSeed(now: Date = new Date()): void {
  if (appointmentStore.getById(VISIT_APPOINTMENT_ID)) return;
  const doctor = getDoctor("dr-sara-mohammadi");
  if (!doctor) return;
  const start = new Date(now.getTime() + 5 * 60_000);
  // Prefer the :07/:37 grid when the next grid slot is inside the
  // 15-minute join window; otherwise fall back to now + 5 minutes
  // nudged off the :00/:30 grid, so the room is open immediately.
  const grid = new Date(start);
  for (let i = 0; i < 30 && grid.getMinutes() % 30 !== 7; i++) {
    grid.setTime(grid.getTime() + 60_000);
  }
  const slot = grid.getTime() - now.getTime() <= 14 * 60_000 ? grid : start;
  if (slot !== grid && slot.getMinutes() % 30 === 0) {
    slot.setTime(slot.getTime() + 7 * 60_000);
  }
  // The stored time is a Tehran wall-clock time (see lib/dates.ts), so
  // it is read off the slot in Tehran, not in the server's timezone.
  const time = timeKeyOf(slot);
  appointmentStore.insertSeeded({
    id: VISIT_APPOINTMENT_ID,
    patientId: DEMO_PATIENT_ID,
    doctorId: doctor.id,
    clinicId: doctor.clinicId,
    dateKey: dateKeyOf(slot),
    time,
    visitType: "online",
    status: "booked",
    feeToman: doctor.feeToman,
    paymentStatus: "paid",
    createdAt: now.getTime(),
    updatedAt: now.getTime(),
  });
}

let seeded = false;

/** Idempotently seed the demo patient's profile, history and records. */
export function ensurePatientSeed(now: Date = new Date()): void {
  if (seeded) return;
  seeded = true;
  seedProfile();
  const history = seedHistory(now);
  seedRecords(history, now);
}

/* ------------------------------------------------------------------ */
/* Notification producers                                              */
/* ------------------------------------------------------------------ */

function appointmentText(appointment: Appointment): { doctorFa: string; doctorEn: string; when: string } {
  const doctor = getDoctor(appointment.doctorId);
  return {
    doctorFa: doctor?.name.fa ?? "",
    doctorEn: doctor?.name.en ?? "",
    when: `${appointment.dateKey} ${appointment.time}`,
  };
}

/**
 * Phase 10 producer: a slot opened for a waitlisted patient. Called
 * by the waitlist notifier after a cancellation, reschedule or
 * schedule change frees a slot the patient queued for.
 */
export function notifyWaitlistOpened(patientId: string, doctorId: string, dateKey: string): PatientNotification {
  const doctor = getDoctor(doctorId);
  return notificationStore.add({
    patientId,
    type: "waitlist_slot_open",
    title: { fa: "نوبت خالی شد", en: "A slot opened up" },
    body: {
      fa: `برای ${doctor?.name.fa ?? ""} در ${dateKey} نوبت خالی شد؛ می‌توانید همین حالا رزرو کنید.`,
      en: `A slot opened up with ${doctor?.name.en ?? ""} on ${dateKey}; you can book it now.`,
    },
  });
}

/**
 * Emit the feed notification for a booking-lifecycle action. Called by
 * the appointment API routes after the engine has committed the change;
 * the notification is persisted first, then pushed to SSE subscribers.
 */
export function notifyAppointmentEvent(
  type: "appointment_booked" | "appointment_cancelled" | "appointment_rescheduled",
  appointment: Appointment,
): PatientNotification {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  const copy = {
    appointment_booked: {
      title: { fa: "نوبت شما ثبت شد", en: "Appointment booked" },
      body: { fa: `نوبت شما با ${doctorFa} برای ${when} ثبت شد.`, en: `Your appointment with ${doctorEn} on ${when} is booked.` },
    },
    appointment_cancelled: {
      title: { fa: "نوبت لغو شد", en: "Appointment cancelled" },
      body: { fa: `نوبت شما با ${doctorFa} در ${when} لغو شد.`, en: `Your appointment with ${doctorEn} on ${when} was cancelled.` },
    },
    appointment_rescheduled: {
      title: { fa: "نوبت جابه‌جا شد", en: "Appointment rescheduled" },
      body: { fa: `نوبت شما با ${doctorFa} به ${when} منتقل شد.`, en: `Your appointment with ${doctorEn} moved to ${when}.` },
    },
  }[type];
  return notificationStore.add({
    patientId: appointment.patientId,
    type,
    appointmentId: appointment.id,
    title: copy.title,
    body: copy.body,
  });
}

/**
 * Phase 5 producer: reception checked the patient in. Called by the
 * clinic check-in route after the store has committed the transition.
 */
export function notifyCheckIn(appointment: Appointment): PatientNotification {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  return notificationStore.add({
    patientId: appointment.patientId,
    type: "appointment_checked_in",
    appointmentId: appointment.id,
    title: { fa: "پذیرش شما انجام شد", en: "Checked in" },
    body: {
      fa: `پذیرش شما برای نوبت با ${doctorFa} در ${when} ثبت شد.`,
      en: `You are checked in for your appointment with ${doctorEn} on ${when}.`,
    },
  });
}

/**
 * Phase 5 producer: the doctor completed the visit. Emits
 * `visit_completed` always and `prescription_ready` when a prescription
 * was written — the same prescription the patient reads in their
 * medical record (Phase 4 RecordStore).
 */
export function notifyVisitCompleted(appointment: Appointment, withPrescription: boolean): PatientNotification[] {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  const emitted = [
    notificationStore.add({
      patientId: appointment.patientId,
      type: "visit_completed",
      appointmentId: appointment.id,
      title: { fa: "ویزیت شما کامل شد", en: "Visit completed" },
      body: {
        fa: `ویزیت شما با ${doctorFa} در ${when} کامل شد.`,
        en: `Your visit with ${doctorEn} on ${when} is completed.`,
      },
    }),
  ];
  if (withPrescription) {
    emitted.push(
      notificationStore.add({
        patientId: appointment.patientId,
        type: "prescription_ready",
        appointmentId: appointment.id,
        title: { fa: "نسخه‌ی شما آماده است", en: "Your prescription is ready" },
        body: {
          fa: `نسخه‌ی ویزیت شما با ${doctorFa} در پرونده‌ی پزشکی شما ثبت شد.`,
          en: `The prescription from your visit with ${doctorEn} is in your medical record.`,
        },
      }),
    );
  }
  return emitted;
}

/**
 * Phase 6 producer: the visit-fee payment lifecycle. Called by the
 * payment service after the gateway outcome has been committed —
 * success and refund on their happy paths, failure when a gateway
 * trip ends without money moving (the appointment stays payable).
 */
export function notifyPaymentEvent(
  type: "payment_succeeded" | "payment_failed" | "payment_refunded",
  appointment: Appointment,
): PatientNotification {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  const copy = {
    payment_succeeded: {
      title: { fa: "پرداخت انجام شد", en: "Payment succeeded" },
      body: {
        fa: `حق ویزیت نوبت شما با ${doctorFa} در ${when} به مبلغ ${appointment.feeToman} تومان پرداخت شد.`,
        en: `The visit fee for your appointment with ${doctorEn} on ${when} was paid (${appointment.feeToman} Toman).`,
      },
    },
    payment_failed: {
      title: { fa: "پرداخت ناموفق بود", en: "Payment failed" },
      body: {
        fa: `پرداخت حق ویزیت نوبت شما با ${doctorFa} در ${when} کامل نشد؛ می‌توانید دوباره تلاش کنید.`,
        en: `The visit-fee payment for your appointment with ${doctorEn} on ${when} did not complete; you can try again.`,
      },
    },
    payment_refunded: {
      title: { fa: "مبلغ ویزیت برگشت داده شد", en: "Visit fee refunded" },
      body: {
        fa: `با لغو نوبت، حق ویزیت ${appointment.feeToman} تومان به شما برگشت داده شد.`,
        en: `Your visit fee of ${appointment.feeToman} Toman was refunded after the cancellation.`,
      },
    },
  }[type];
  return notificationStore.add({
    patientId: appointment.patientId,
    type,
    appointmentId: appointment.id,
    title: copy.title,
    body: copy.body,
  });
}

/**
 * Phase 7 producers: the visit room going live and the doctor ending
 * it. Both notify the patient (the NotificationStore is the patient's
 * feed); the producers are called by the room routes only after the
 * room store has committed the transition — visit_started exactly once
 * per room (on the join that takes it live), visit_ended on the end.
 */
export function notifyVisitStarted(appointment: Appointment): PatientNotification {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  return notificationStore.add({
    patientId: appointment.patientId,
    type: "visit_started",
    appointmentId: appointment.id,
    title: { fa: "ویزیت آنلاین شروع شد", en: "Online visit started" },
    body: {
      fa: `ویزیت آنلاین شما با ${doctorFa} (${when}) آغاز شد؛ پزشک وارد اتاق ویزیت شده است.`,
      en: `Your online visit with ${doctorEn} (${when}) has started; the doctor has joined the visit room.`,
    },
  });
}

export function notifyVisitEnded(appointment: Appointment, durationMs?: number): PatientNotification {
  const { doctorFa, doctorEn, when } = appointmentText(appointment);
  const minutes = durationMs !== undefined ? Math.max(1, Math.round(durationMs / 60_000)) : undefined;
  return notificationStore.add({
    patientId: appointment.patientId,
    type: "visit_ended",
    appointmentId: appointment.id,
    title: { fa: "ویزیت آنلاین پایان یافت", en: "Online visit ended" },
    body: {
      fa: `ویزیت آنلاین شما با ${doctorFa} (${when}) پایان یافت${minutes ? `؛ مدت ویزیت ${minutes} دقیقه بود` : ""}. خلاصه‌ی ویزیت در اتاق ویزیت و پرونده‌ی شما در دسترس است.`,
      en: `Your online visit with ${doctorEn} (${when}) has ended${minutes ? `; it lasted ${minutes} minute${minutes === 1 ? "" : "s"}` : ""}. The visit summary is available in the visit room and your record.`,
    },
  });
}

/**
 * Deliver the "next appointment" reminder exactly once per upcoming
 * appointment. Called when the patient opens the notifications feed or
 * connects to the SSE stream, so the reminder is demonstrably delivered
 * on connect without a background scheduler (single-instance demo).
 * The "next" appointment is the same Tehran-anchored, soonest-first
 * definition the dashboard uses (upcomingAppointments) — so the
 * reminder is for the patient's next real booking, never for the demo
 * visit seed the panel re-seeds ~5 minutes ahead. Cross-instance
 * duplicates are stopped by the read-through the feed/SSE routes run
 * before this call (refreshNotificationsForPatient); the feed's render
 * dedupe collapses copies that already exist in Neon.
 */
export function ensureUpcomingReminder(patientId: string, now: Date = new Date()): PatientNotification | undefined {
  ensurePatientSeed(now);
  // upcomingAppointments() is the same Tehran-anchored, soonest-first
  // definition the dashboard uses — and it excludes the demo visit
  // seed, so the reminder is for the patient's next real booking,
  // never for the room fixture the panel re-seeds ~5 minutes ahead.
  // Store rows carry dateKey; the helper reads the panel view's
  // `date`, so map first, then resolve the winner back to its row
  // for the notification text.
  const nextView = upcomingAppointments(
    appointmentStore.listForPatient(patientId).map((a) => ({ ...a, date: a.dateKey })),
    now,
  )[0];
  if (!nextView) return undefined;
  const next = appointmentStore.getById(nextView.id ?? "");
  if (!next) return undefined;
  if (notificationStore.hasReminderFor(patientId, next.id)) return undefined;
  const { doctorFa, doctorEn, when } = appointmentText(next);
  return notificationStore.add({
    patientId,
    type: "appointment_reminder",
    appointmentId: next.id,
    title: { fa: "یادآور نوبت", en: "Appointment reminder" },
    body: {
      fa: `نوبت بعدی شما با ${doctorFa} در ${when} است.`,
      en: `Your next appointment with ${doctorEn} is on ${when}.`,
    },
  });
}
