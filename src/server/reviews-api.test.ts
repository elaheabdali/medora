import { describe, expect, it } from "vitest";
import { presentPatientReview, presentReview } from "./reviews-api";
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
