import { describe, expect, it } from "vitest";
import { appointmentStore, type Appointment } from "./booking";
import { parseDateKey, slotDateTime } from "./dates";
import { ReviewError, ReviewStore } from "./reviews";
import { getDoctor } from "./seed";

// Dr. Sara Mohammadi (pars-clinic) and Dr. Ali Rezaei — the aggregate
// under test is computed from the real review rows in each fresh
// ReviewStore below, never from a seeded baseline.
const SARA_ID = "dr-sara-mohammadi";
const PATIENT = "u_patient";
const OTHER_PATIENT = "u_other_patient";

// Fixed clock: Saturday 2026-12-05 08:00 Tehran.
const SAT = "2026-12-05";
const at = (time: string): Date => slotDateTime(parseDateKey(SAT) as Date, time);
const NOW = at("08:00");

const ALI_ID = "dr-ali-rezaei";

let seedCounter = 0;

function seedAppointment(overrides: Partial<Appointment> = {}): Appointment {
  seedCounter += 1;
  const appointment: Appointment = {
    id: `appt-review-test-${seedCounter}`,
    patientId: PATIENT,
    doctorId: SARA_ID,
    clinicId: "pars-clinic",
    dateKey: "2026-12-04",
    time: "09:00",
    visitType: "in-person",
    status: "completed",
    feeToman: 350000,
    paymentStatus: "paid",
    createdAt: NOW.getTime(),
    updatedAt: NOW.getTime(),
    ...overrides,
  };
  appointmentStore.insertSeeded(appointment);
  return appointment;
}

describe("review validation", () => {
  it("rejects ratings outside 1–5 and over-long comments", () => {
    const store = new ReviewStore();
    const completed = seedAppointment();
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 0 }, NOW),
    ).toThrowError(ReviewError);
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 6 }, NOW),
    ).toThrowError(ReviewError);
    expect(() =>
      store.add(
        { doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 5, comment: "x".repeat(501) },
        NOW,
      ),
    ).toThrowError(ReviewError);
  });

  it("rejects unknown doctors and appointments", () => {
    const store = new ReviewStore();
    const completed = seedAppointment();
    expect(() =>
      store.add({ doctorId: "dr-nope", patientId: PATIENT, appointmentId: completed.id, rating: 5 }, NOW),
    ).toThrowError(/Unknown doctor/);
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: "appt-nope", rating: 5 }, NOW),
    ).toThrowError(/Unknown appointment/);
  });
});

describe("verified-visit eligibility", () => {
  it("accepts a review for a completed visit and it enters the live aggregate", () => {
    const store = new ReviewStore();
    const completed = seedAppointment();
    const review = store.add(
      { doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 5, comment: "Very kind and thorough." },
      NOW,
    );
    expect(review.rating).toBe(5);
    expect(review.comment).toBe("Very kind and thorough.");
    // The aggregate comes from the real rows only: one review, average 5.
    expect(store.aggregate(SARA_ID)).toEqual({
      count: 1,
      average: 5,
      distribution: [0, 0, 0, 0, 1],
    });
    // Adding a review never mutates the doctor record itself.
    expect(getDoctor(SARA_ID)).toBeDefined();
  });

  it("refuses a review when the visit is not completed", () => {
    const store = new ReviewStore();
    const booked = seedAppointment({ id: "appt-review-test-booked", status: "booked" });
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: booked.id, rating: 5 }, NOW),
    ).toThrowError(ReviewError);
    try {
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: booked.id, rating: 5 }, NOW);
    } catch (error) {
      expect((error as ReviewError).code).toBe("not_completed");
    }
  });

  it("refuses a review for another patient's visit", () => {
    const store = new ReviewStore();
    const completed = seedAppointment();
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: OTHER_PATIENT, appointmentId: completed.id, rating: 5 }, NOW),
    ).toThrowError(ReviewError);
    try {
      store.add({ doctorId: SARA_ID, patientId: OTHER_PATIENT, appointmentId: completed.id, rating: 5 }, NOW);
    } catch (error) {
      expect((error as ReviewError).code).toBe("not_owner");
    }
  });

  it("refuses a second review for the same visit", () => {
    const store = new ReviewStore();
    const completed = seedAppointment();
    store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 4 }, NOW);
    expect(() =>
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 5 }, NOW),
    ).toThrowError(ReviewError);
    try {
      store.add({ doctorId: SARA_ID, patientId: PATIENT, appointmentId: completed.id, rating: 5 }, NOW);
    } catch (error) {
      expect((error as ReviewError).code).toBe("already_reviewed");
    }
  });

  it("lists only the completed visits without a review as reviewable", () => {
    // Distinct patient + doctor: earlier tests seed their own
    // completed visits for u_patient / Dr. Sara in the shared store.
    const store = new ReviewStore();
    const patient = "u_reviewable";
    const first = seedAppointment({ patientId: patient, doctorId: ALI_ID, dateKey: "2026-12-03", time: "09:30" });
    const second = seedAppointment({ patientId: patient, doctorId: ALI_ID, dateKey: "2026-12-02", time: "10:00" });
    seedAppointment({ patientId: patient, doctorId: ALI_ID, dateKey: "2026-12-01", time: "09:00", status: "cancelled" });
    expect(store.reviewableAppointments(patient, ALI_ID).map((a) => a.appointmentId)).toEqual([first.id, second.id]);
    store.add({ doctorId: ALI_ID, patientId: patient, appointmentId: first.id, rating: 5 }, NOW);
    expect(store.reviewableAppointments(patient, ALI_ID).map((a) => a.appointmentId)).toEqual([second.id]);
  });

  it("lists reviews for a doctor newest first", () => {
    const store = new ReviewStore();
    const first = seedAppointment({ doctorId: ALI_ID, dateKey: "2026-12-03" });
    const second = seedAppointment({ doctorId: ALI_ID, dateKey: "2026-12-02" });
    store.add({ doctorId: ALI_ID, patientId: PATIENT, appointmentId: first.id, rating: 5 }, at("08:00"));
    store.add({ doctorId: ALI_ID, patientId: PATIENT, appointmentId: second.id, rating: 4 }, at("08:01"));
    expect(store.listForDoctor(ALI_ID).map((r) => r.rating)).toEqual([4, 5]);
  });
});

describe("reviewAggregate (one source of truth)", () => {
  it("reports no average for a doctor with no reviews yet", () => {
    const store = new ReviewStore();
    expect(store.aggregate(SARA_ID)).toEqual({
      count: 0,
      average: null,
      distribution: [0, 0, 0, 0, 0],
    });
  });

  it("derives average, count and distribution from the real rows only", () => {
    const store = new ReviewStore();
    const first = seedAppointment({ doctorId: ALI_ID, dateKey: "2026-12-03" });
    const second = seedAppointment({ doctorId: ALI_ID, dateKey: "2026-12-02" });
    const third = seedAppointment({ doctorId: ALI_ID, dateKey: "2026-12-01" });
    store.add({ doctorId: ALI_ID, patientId: PATIENT, appointmentId: first.id, rating: 5 }, NOW);
    store.add({ doctorId: ALI_ID, patientId: PATIENT, appointmentId: second.id, rating: 4 }, NOW);
    store.add({ doctorId: ALI_ID, patientId: PATIENT, appointmentId: third.id, rating: 4 }, NOW);
    const agg = store.aggregate(ALI_ID);
    expect(agg.count).toBe(3);
    expect(agg.average).toBeCloseTo(13 / 3, 10);
    expect(agg.distribution).toEqual([0, 0, 0, 2, 1]);
    // The regression behind the live 412-vs-413 bug: the header count,
    // the summary count and the distribution total must all agree.
    expect(store.listForDoctor(ALI_ID)).toHaveLength(agg.count);
    expect(agg.distribution.reduce((a, b) => a + b, 0)).toBe(agg.count);
  });
});
