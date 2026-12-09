import { describe, expect, it } from "vitest";
import { appointmentStore } from "@/lib/booking";
import { reviewStore } from "@/lib/reviews";
import { presentDoctorReviews, presentPatientReview, presentReview } from "./reviews-api";
import type { DoctorReview } from "@/lib/reviews";

/**
 * Phase 10 tests — the review presenters. The public list stays
 * minimal (no appointment ids), while the signed-in patient's own
 * list must carry the appointment id — "My appointments" marks each
 * completed visit as reviewed from it (a missing id silently left
 * every rate button visible after a successful review).
 */

const REVIEW: DoctorReview = {
  id: "rvw-test-1",
  doctorId: "dr-sara-mohammadi",
  patientId: "u_patient",
  appointmentId: "appt-seed-history-1",
  rating: 5,
  comment: "Great visit.",
  createdAt: 1796807571107,
};

describe("presentReview", () => {
  it("omits the appointment id from the public list", () => {
    const presented = presentReview(REVIEW);
    expect(presented).toEqual({
      id: "rvw-test-1",
      rating: 5,
      comment: "Great visit.",
      patientName: { fa: "نگار کریمی", en: "Negar Karimi" },
      createdAt: 1796807571107,
    });
    expect("appointmentId" in presented).toBe(false);
  });
});

describe("presentPatientReview", () => {
  it("carries the appointment id for the patient's own list", () => {
    const presented = presentPatientReview(REVIEW);
    expect(presented.appointmentId).toBe("appt-seed-history-1");
    expect(presented.rating).toBe(5);
    expect(presented.patientName.fa).toBe("نگار کریمی");
  });
});

describe("presentDoctorReviews", () => {
  it("reports no average and zero reviews for an unreviewed doctor", () => {
    const data = presentDoctorReviews("dr-ali-rezaei");
    expect(data).not.toHaveProperty("error");
    if ("error" in data) throw new Error("unreachable");
    expect(data.average).toBeNull();
    expect(data.count).toBe(0);
    expect(data.reviews).toEqual([]);
  });

  it("derives average and count from the real rows, never a baseline", () => {
    // The live 412-vs-413 bug: the header showed the seeded count
    // while the summary counted real rows. Both now come from the
    // same aggregate, so count always equals the list length.
    const completed = {
      id: "appt-presenter-test-1",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      dateKey: "2026-12-01",
      time: "09:00",
      visitType: "in-person",
      status: "completed",
      feeToman: 350000,
      paymentStatus: "paid",
      createdAt: 1796807571107,
      updatedAt: 1796807571107,
    } as const;
    appointmentStore.insertSeeded({ ...completed });
    reviewStore.add(
      { doctorId: "dr-sara-mohammadi", patientId: "u_patient", appointmentId: completed.id, rating: 5, comment: "Great visit." },
      new Date(1796807571107),
    );
    const data = presentDoctorReviews("dr-sara-mohammadi", "u_patient");
    expect(data).not.toHaveProperty("error");
    if ("error" in data) throw new Error("unreachable");
    expect(data.average).toBe(5);
    expect(data.count).toBe(1);
    expect(data.reviews).toHaveLength(data.count);
    expect(data.myReviewable).toEqual([]);
  });

  it("returns not_found for an unknown doctor", () => {
    expect(presentDoctorReviews("dr-nope")).toEqual({ error: "not_found" });
  });
});
