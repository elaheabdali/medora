import { describe, expect, it } from "vitest";
import {
  appointmentStore,
  generateAvailableSlots,
  getDaySlots,
  type Appointment,
} from "./booking";
import { addDays, dateKeyOf } from "./dates";
import { filterDoctors, searchDoctors } from "./doctors";
import { notificationStore, recordStore } from "./patient";
import type { DayScheduleInput } from "./schedule";
import { DOCTORS, getClinic, getDoctor } from "./seed";
import { aiSummaryStore } from "./ai";
import {
  addClinicDoctor,
  checkInForClinic,
  clinicQueue,
  completeVisit,
  doctorPatients,
  doctorQueue,
  previewAiSummary,
  setClinicDoctorActive,
  updateOwnClinicSettings,
  updateOwnSchedule,
  type PrescriptionInput,
} from "./staff";
import { TenantAccessError } from "./tenant";
import { EMPTY_FILTERS } from "./types";
import { findUserById, type User } from "./users";

/**
 * Phase 5 tests — doctor/clinic panels.
 *
 * Vitest isolates modules per test file, so this file gets fresh
 * singletons: the appointment store starts empty and the directory is
 * the pristine seed. Tests that mutate a shared record (Ali's
 * schedule, the Pars clinic phone) restore it before finishing.
 */

const doctorUser = findUserById("u_doctor") as User; // Sara Mohammadi, Pars
const secretaryUser = findUserById("u_secretary") as User; // Pars
const PATIENT = "u_patient";
const OTHER_PATIENT = "u_other_patient";

const aliUser: User = {
  id: "u_doctor_ali",
  phone: "09120000012",
  role: "doctor",
  name: { fa: "دکتر علی رضایی", en: "Dr. Ali Rezaei" },
  clinicId: "pars-clinic",
  doctorId: "dr-ali-rezaei",
};

const mehrDoctorUser: User = {
  id: "u_doctor_reza",
  phone: "09120000013",
  role: "doctor",
  name: { fa: "دکتر رضا حسینی", en: "Dr. Reza Hosseini" },
  clinicId: "mehr-clinic",
  doctorId: "dr-reza-hosseini",
};

function bookFuture(doctorId: string, patientId: string, now = new Date()): Appointment {
  const doctor = getDoctor(doctorId);
  if (!doctor) throw new Error(`unknown doctor ${doctorId}`);
  const slot = generateAvailableSlots(doctor, appointmentStore.all(), now, 21)[0];
  if (!slot) throw new Error(`no future slot for ${doctorId}`);
  return appointmentStore.book({
    patientId,
    doctorId,
    dateKey: dateKeyOf(slot.date),
    time: slot.time,
    visitType: doctor.visitTypes[0],
    now,
  });
}

function week(blocks: Partial<Record<number, { start: string; end: string; slotMinutes: number }>>): DayScheduleInput[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
    const block = blocks[weekday];
    return block
      ? { weekday, start: block.start, end: block.end, slotMinutes: block.slotMinutes }
      : { weekday, start: null, end: null, slotMinutes: 30 };
  });
}

const ALI_ORIGINAL = week({
  6: { start: "16:00", end: "19:00", slotMinutes: 30 },
  0: { start: "16:00", end: "19:00", slotMinutes: 30 },
  1: { start: "16:00", end: "19:00", slotMinutes: 30 },
  2: { start: "16:00", end: "19:00", slotMinutes: 30 },
  3: { start: "16:00", end: "19:00", slotMinutes: 30 },
  4: { start: "16:00", end: "19:00", slotMinutes: 30 },
});

const MONDAY_ONLY = week({ 1: { start: "10:00", end: "11:00", slotMinutes: 30 } });

const RX: PrescriptionInput = {
  items: [
    {
      name: { fa: "آسپرین", en: "Aspirin" },
      dosage: "80 mg",
      instructions: { fa: "روزی یک عدد بعد از غذا", en: "One tablet daily after food" },
    },
  ],
  notes: { fa: "سه ماه دیگر مراجعه شود.", en: "Review in three months." },
};

/* ------------------------------------------------------------------ */

describe("doctor queue + patients scoping", () => {
  it("a doctor's queue contains only their own appointments", () => {
    const mine = bookFuture("dr-sara-mohammadi", PATIENT);
    const foreign = bookFuture("dr-ali-rezaei", OTHER_PATIENT);
    const queue = doctorQueue("dr-sara-mohammadi");
    const all = [...queue.today, ...queue.upcoming, ...queue.history];
    expect(all.some((a) => a.id === mine.id)).toBe(true);
    expect(all.some((a) => a.id === foreign.id)).toBe(false);
    expect(all.every((a) => a.doctorId === "dr-sara-mohammadi")).toBe(true);
  });

  it("my patients are derived from the doctor's own appointments only", () => {
    bookFuture("dr-sara-mohammadi", PATIENT);
    const patients = doctorPatients("dr-sara-mohammadi");
    const entry = patients.find((p) => p.patientId === PATIENT);
    expect(entry).toBeDefined();
    expect(entry?.visits).toBeGreaterThanOrEqual(2);
    // The other patient only ever saw Ali — never Sara.
    expect(patients.some((p) => p.patientId === OTHER_PATIENT)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */

describe("working-hours management", () => {
  it("a schedule edit changes the slots the engine generates", () => {
    const doctor = getDoctor("dr-ali-rezaei") as NonNullable<ReturnType<typeof getDoctor>>;
    const now = new Date();
    // Find the next Monday and the next Wednesday from tomorrow.
    const nextWeekday = (weekday: number) => {
      for (let i = 1; i <= 7; i++) {
        const day = addDays(now, i);
        if (day.getDay() === weekday) return day;
      }
      throw new Error("unreachable");
    };
    try {
      updateOwnSchedule(aliUser, MONDAY_ONLY, now);
      const mondaySlots = getDaySlots(doctor, nextWeekday(1), appointmentStore.all(), now);
      expect(mondaySlots.map((s) => s.time)).toEqual(["10:00", "10:30"]);
      const wednesdaySlots = getDaySlots(doctor, nextWeekday(3), appointmentStore.all(), now);
      expect(wednesdaySlots).toEqual([]);
    } finally {
      updateOwnSchedule(aliUser, ALI_ORIGINAL, now);
    }
  });

  it("bookings on slots the new schedule drops are surfaced, never deleted", () => {
    const now = new Date();
    const booking = bookFuture("dr-ali-rezaei", OTHER_PATIENT, now); // an evening slot
    try {
      const result = updateOwnSchedule(aliUser, MONDAY_ONLY, now);
      expect(result.affectedBookings.some((a) => a.id === booking.id)).toBe(true);
      const after = appointmentStore.getById(booking.id);
      expect(after?.status).toBe("booked"); // untouched
      expect(after?.time).toBe(booking.time);
    } finally {
      updateOwnSchedule(aliUser, ALI_ORIGINAL, now);
    }
  });

  it("editing my schedule leaves a colleague's schedule untouched, and bad hours are rejected", () => {
    const saraBefore = JSON.stringify(getDoctor("dr-sara-mohammadi")?.weeklySchedule);
    try {
      updateOwnSchedule(aliUser, MONDAY_ONLY);
      expect(JSON.stringify(getDoctor("dr-sara-mohammadi")?.weeklySchedule)).toBe(saraBefore);
      expect(() =>
        updateOwnSchedule(aliUser, week({ 1: { start: "11:00", end: "10:00", slotMinutes: 30 } })),
      ).toThrowError(expect.objectContaining({ code: "invalid_hours" }));
    } finally {
      updateOwnSchedule(aliUser, ALI_ORIGINAL);
    }
  });
});

/* ------------------------------------------------------------------ */

describe("reception check-in", () => {
  it("check-in flips the status, notifies the patient, and locks patient cancel/reschedule", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const updated = checkInForClinic(secretaryUser, booking.id);
    expect(updated.status).toBe("checked_in");
    const feed = notificationStore.listForPatient(PATIENT);
    expect(feed.some((n) => n.type === "appointment_checked_in" && n.appointmentId === booking.id)).toBe(true);
    expect(() => appointmentStore.cancel(booking.id, PATIENT)).toThrowError(
      expect.objectContaining({ code: "already_checked_in" }),
    );
    expect(() =>
      appointmentStore.reschedule(booking.id, PATIENT, { dateKey: booking.dateKey, time: "09:00" }),
    ).toThrowError(expect.objectContaining({ code: "already_checked_in" }));
    expect(() => checkInForClinic(secretaryUser, booking.id)).toThrowError(
      expect.objectContaining({ code: "already_checked_in" }),
    );
  });

  it("a secretary sees and affects only their own clinic's queue", () => {
    const foreign = bookFuture("dr-reza-hosseini", OTHER_PATIENT); // Mehr Clinic
    expect(clinicQueue("pars-clinic", foreign.dateKey).some((a) => a.id === foreign.id)).toBe(false);
    expect(clinicQueue("mehr-clinic", foreign.dateKey).some((a) => a.id === foreign.id)).toBe(true);
    expect(() => checkInForClinic(secretaryUser, foreign.id)).toThrow(TenantAccessError);
    expect(appointmentStore.getById(foreign.id)?.status).toBe("booked"); // zero effect
  });
});

/* ------------------------------------------------------------------ */

describe("complete visit + prescription", () => {
  it("the appointment's own doctor completes it and the patient reads the prescription", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const result = completeVisit(doctorUser, booking.id, RX);
    expect(result.appointment.status).toBe("completed");
    const stored = recordStore.forAppointment(PATIENT, booking.id);
    expect(stored?.items[0]?.name.en).toBe("Aspirin");
    // Owner-only: another patient cannot read it.
    expect(recordStore.forAppointment(OTHER_PATIENT, booking.id)).toBeUndefined();
    const feed = notificationStore.listForPatient(PATIENT);
    expect(feed.some((n) => n.type === "visit_completed" && n.appointmentId === booking.id)).toBe(true);
    expect(feed.some((n) => n.type === "prescription_ready" && n.appointmentId === booking.id)).toBe(true);
  });

  it("another doctor of the same clinic cannot complete it (not_owner)", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    expect(() => completeVisit(aliUser, booking.id)).toThrowError(expect.objectContaining({ code: "not_owner" }));
    expect(appointmentStore.getById(booking.id)?.status).toBe("booked");
  });

  it("a doctor of another clinic cannot complete it (tenant boundary)", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    expect(() => completeVisit(mehrDoctorUser, booking.id)).toThrow(TenantAccessError);
    expect(appointmentStore.getById(booking.id)?.status).toBe("booked");
  });

  it("completing a cancelled appointment is a conflict, and an invalid prescription completes nothing", () => {
    const cancelled = bookFuture("dr-sara-mohammadi", PATIENT);
    appointmentStore.cancel(cancelled.id, PATIENT);
    expect(() => completeVisit(doctorUser, cancelled.id)).toThrowError(
      expect.objectContaining({ code: "already_cancelled" }),
    );
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    expect(() => completeVisit(doctorUser, booking.id, { items: [], notes: { fa: "", en: "" } })).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(appointmentStore.getById(booking.id)?.status).toBe("booked");
  });
});

/* ------------------------------------------------------------------ */

describe("AI visit summary (Phase 9)", () => {
  const NOTES = { fa: "بیمار از تپش قلب شکایت دارد. فشار خون طبیعی است.", en: "Patient complains of palpitations. Blood pressure is normal." };

  it("preview builds a summary without completing or storing anything", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const content = previewAiSummary(doctorUser, booking.id, NOTES, RX.items);
    expect(content.chiefComplaint.fa).toBe("بیمار از تپش قلب شکایت دارد");
    expect(content.prescriptionNote?.en).toContain("Aspirin");
    expect(content.recommendations.fa).toContain("فشار خون");
    expect(appointmentStore.getById(booking.id)?.status).toBe("booked");
    expect(aiSummaryStore.forAppointment(PATIENT, booking.id)).toBeUndefined();
  });

  it("preview rejects another doctor, another clinic, and a cancelled appointment", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    expect(() => previewAiSummary(aliUser, booking.id, NOTES)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    expect(() => previewAiSummary(mehrDoctorUser, booking.id, NOTES)).toThrow(TenantAccessError);
    const cancelled = bookFuture("dr-sara-mohammadi", PATIENT);
    appointmentStore.cancel(cancelled.id, PATIENT);
    expect(() => previewAiSummary(doctorUser, cancelled.id, NOTES)).toThrowError(
      expect.objectContaining({ code: "already_cancelled" }),
    );
    expect(() => previewAiSummary(doctorUser, booking.id, { fa: "", en: "" })).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });

  it("completing with visit notes stores the AI summary in the patient record", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const result = completeVisit(doctorUser, booking.id, RX, new Date(), NOTES);
    expect(result.appointment.status).toBe("completed");
    expect(result.aiSummary?.appointmentId).toBe(booking.id);
    expect(result.aiSummary?.provider).toBe("demo");
    const stored = aiSummaryStore.forAppointment(PATIENT, booking.id);
    expect(stored?.content.chiefComplaint.fa).toBe("بیمار از تپش قلب شکایت دارد");
    expect(stored?.content.prescriptionNote?.en).toContain("Aspirin");
    expect(aiSummaryStore.forAppointment(OTHER_PATIENT, booking.id)).toBeUndefined();
  });

  it("completing with a prescription but no visit notes builds the summary from the prescription notes", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const result = completeVisit(doctorUser, booking.id, RX);
    expect(result.aiSummary).toBeDefined();
    expect(result.aiSummary?.content.chiefComplaint.fa).toBe("سه ماه دیگر مراجعه شود");
  });

  it("completing without notes or prescription stores no summary", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    const result = completeVisit(doctorUser, booking.id);
    expect(result.aiSummary).toBeUndefined();
    expect(aiSummaryStore.forAppointment(PATIENT, booking.id)).toBeUndefined();
  });

  it("invalid visit notes complete nothing", () => {
    const booking = bookFuture("dr-sara-mohammadi", PATIENT);
    expect(() => completeVisit(doctorUser, booking.id, undefined, new Date(), { fa: "", en: "" })).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(appointmentStore.getById(booking.id)?.status).toBe("booked");
  });
});

/* ------------------------------------------------------------------ */

describe("clinic doctor management + settings", () => {
  it("a doctor added by the secretary joins their clinic and appears in discovery", () => {
    const created = addClinicDoctor(secretaryUser, {
      name: { fa: "دکتر تست جدید", en: "Dr. Test New" },
      specialtyId: "cardiology",
      feeToman: 150000,
      visitTypes: ["online"],
    });
    expect(created.clinicId).toBe("pars-clinic");
    const found = searchDoctors({ ...EMPTY_FILTERS, q: "Test New" }, new Date());
    expect(found.some((d) => d.id === created.id)).toBe(true);
    // Generated availability exists for the default schedule.
    expect(generateAvailableSlots(created, [], new Date(), 14).length).toBeGreaterThan(0);
  });

  it("deactivation hides the doctor from discovery and blocks booking; reactivation restores both", () => {
    const created = addClinicDoctor(secretaryUser, {
      name: { fa: "دکتر تست دوم", en: "Dr. Test Second" },
      specialtyId: "internal",
      feeToman: 120000,
      visitTypes: ["in-person"],
    });
    setClinicDoctorActive(secretaryUser, created.id, false);
    expect(filterDoctors(DOCTORS, EMPTY_FILTERS).some((d) => d.id === created.id)).toBe(false);
    expect(() => bookFuture(created.id, PATIENT)).toThrowError(expect.objectContaining({ code: "doctor_inactive" }));
    // Existing behaviour: the record itself is still there.
    expect(getDoctor(created.id)).toBeDefined();
    setClinicDoctorActive(secretaryUser, created.id, true);
    expect(filterDoctors(DOCTORS, EMPTY_FILTERS).some((d) => d.id === created.id)).toBe(true);
  });

  it("a secretary cannot deactivate another clinic's doctor", () => {
    expect(() => setClinicDoctorActive(secretaryUser, "dr-reza-hosseini", false)).toThrow(TenantAccessError);
    expect(getDoctor("dr-reza-hosseini")?.active).not.toBe(false);
  });

  it("clinic settings edits apply to the secretary's own clinic only", () => {
    const mehrPhone = getClinic("mehr-clinic").phone;
    try {
      const updated = updateOwnClinicSettings(secretaryUser, { phone: "021-11111111" });
      expect(updated.id).toBe("pars-clinic");
      expect(getClinic("pars-clinic").phone).toBe("021-11111111");
      expect(getClinic("mehr-clinic").phone).toBe(mehrPhone);
      expect(() => updateOwnClinicSettings(secretaryUser, { phone: "not-a-phone" })).toThrowError(
        expect.objectContaining({ code: "invalid_input" }),
      );
      expect(() => updateOwnClinicSettings(secretaryUser, { insurances: ["bogus-insurance"] })).toThrowError(
        expect.objectContaining({ code: "invalid_input" }),
      );
    } finally {
      updateOwnClinicSettings(secretaryUser, { phone: "021-88770011" });
    }
  });
});
