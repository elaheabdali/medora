import { appointmentStore } from "./booking";
import { getDoctor } from "./seed";

/**
 * Doctor reviews (Phase 10) — verified-visit-only ratings, the same
 * trust rule as the Ela storefront: a patient can rate a doctor only
 * after a COMPLETED visit with that doctor, and only once per visit.
 * No completed visit, no review — so the stars on a doctor card are
 * always backed by a real visit, never an anonymous opinion.
 *
 * One source of truth: every displayed review number (average,
 * count, star distribution — on cards, on the detail page, in the
 * smart-suggestions scorer) is computed from the real review rows
 * below. There is no seeded baseline: a doctor with no reviews yet
 * shows no average at all, never an invented one.
 */

export interface DoctorReview {
  id: string;
  doctorId: string;
  patientId: string;
  /** The completed visit this review is anchored to (unique). */
  appointmentId: string;
  /** Whole stars, 1–5. */
  rating: number;
  /** Optional free text, at most MAX_COMMENT_LENGTH chars. */
  comment: string;
  createdAt: number;
}

export const MAX_COMMENT_LENGTH = 500;

export type ReviewErrorCode =
  | "not_found"
  | "not_owner"
  | "not_completed"
  | "already_reviewed"
  | "invalid_rating"
  | "invalid_comment";

export class ReviewError extends Error {
  readonly code: ReviewErrorCode;

  constructor(code: ReviewErrorCode, message: string) {
    super(message);
    this.name = "ReviewError";
    this.code = code;
  }
}

/** Validate the write payload before touching any store. */
export function validateReviewInput(input: { rating: unknown; comment?: unknown }): ReviewErrorCode | undefined {
  if (typeof input.rating !== "number" || !Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return "invalid_rating";
  }
  if (input.comment !== undefined && (typeof input.comment !== "string" || input.comment.length > MAX_COMMENT_LENGTH)) {
    return "invalid_comment";
  }
  return undefined;
}

/**
 * The live review aggregate for one doctor — computed from real
 * review rows only. `average` is null while the doctor has no
 * reviews yet, so callers show "no reviews yet" instead of an
 * invented number. `distribution` counts per star value, index 0 =
 * 1★ … index 4 = 5★; its entries always sum to `count`.
 */
export interface ReviewAggregate {
  count: number;
  average: number | null;
  distribution: [number, number, number, number, number];
}

export function emptyAggregate(): ReviewAggregate {
  return { count: 0, average: null, distribution: [0, 0, 0, 0, 0] };
}

export interface AddReviewInput {
  doctorId: string;
  patientId: string;
  appointmentId: string;
  rating: number;
  comment?: string;
}

let reviewCounter = 0;

export class ReviewStore {
  private reviews: DoctorReview[] = [];
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration seam (Neon rows back into the cache). */
  restore(review: DoctorReview): void {
    if (this.reviews.some((r) => r.id === review.id)) return;
    this.reviews.push({ ...review });
  }

  all(): DoctorReview[] {
    return [...this.reviews];
  }

  getByAppointment(appointmentId: string): DoctorReview | undefined {
    return this.reviews.find((r) => r.appointmentId === appointmentId);
  }

  /** Newest first — the detail page reads the top of the list. */
  listForDoctor(doctorId: string): DoctorReview[] {
    return this.reviews.filter((r) => r.doctorId === doctorId).sort((a, b) => b.createdAt - a.createdAt);
  }

  listForPatient(patientId: string): DoctorReview[] {
    return this.reviews.filter((r) => r.patientId === patientId).sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * The patient's completed visits with this doctor that have no
   * review yet — the visits a review form may be anchored to.
   */
  reviewableAppointments(patientId: string, doctorId: string): { appointmentId: string; dateKey: string; time: string }[] {
    return appointmentStore
      .all()
      .filter(
        (a) => a.patientId === patientId && a.doctorId === doctorId && a.status === "completed" && !this.getByAppointment(a.id),
      )
      .map((a) => ({ appointmentId: a.id, dateKey: a.dateKey, time: a.time }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.time.localeCompare(a.time));
  }

  /**
   * The live aggregate for one doctor, from this store's rows only.
   * The header count, the summary count and the distribution total
   * all come from this one call, so they can never disagree.
   */
  aggregate(doctorId: string): ReviewAggregate {
    const rows = this.listForDoctor(doctorId);
    const distribution: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let sum = 0;
    for (const row of rows) {
      distribution[row.rating - 1] += 1;
      sum += row.rating;
    }
    return {
      count: rows.length,
      average: rows.length === 0 ? null : sum / rows.length,
      distribution,
    };
  }

  /**
   * Add a verified review. Eligibility is enforced here, in one
   * place, so the API route and the tests share the same rules:
   * doctor + appointment exist, the appointment belongs to the
   * patient, the visit is completed, and the visit has no review yet.
   * The aggregate is derived live from the stored rows (see
   * `aggregate`), never folded into a stored counter.
   */
  add(input: AddReviewInput, now: Date = new Date()): DoctorReview {
    const invalid = validateReviewInput({ rating: input.rating, comment: input.comment });
    if (invalid) throw new ReviewError(invalid, `Invalid review input: ${invalid}`);
    const doctor = getDoctor(input.doctorId);
    if (!doctor) throw new ReviewError("not_found", `Unknown doctor: ${input.doctorId}`);
    const appointment = appointmentStore.getById(input.appointmentId);
    if (!appointment) throw new ReviewError("not_found", `Unknown appointment: ${input.appointmentId}`);
    if (appointment.patientId !== input.patientId) {
      throw new ReviewError("not_owner", `Appointment ${input.appointmentId} belongs to another patient`);
    }
    if (appointment.doctorId !== input.doctorId) {
      throw new ReviewError("not_found", `Appointment ${input.appointmentId} is not with doctor ${input.doctorId}`);
    }
    if (appointment.status !== "completed") {
      throw new ReviewError("not_completed", `Appointment ${input.appointmentId} is ${appointment.status}, not completed`);
    }
    if (this.getByAppointment(input.appointmentId)) {
      throw new ReviewError("already_reviewed", `Appointment ${input.appointmentId} already has a review`);
    }
    reviewCounter += 1;
    const review: DoctorReview = {
      id: `rvw-${now.getTime()}-${reviewCounter}`,
      doctorId: input.doctorId,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      rating: input.rating,
      comment: (input.comment ?? "").trim(),
      createdAt: now.getTime(),
    };
    this.reviews.push(review);
    this.changed();
    return review;
  }
}

/*
 * Process-wide singleton, pinned to `globalThis` so the RSC and
 * route-handler module layers share one instance (see lib/seed.ts).
 */
const reviewsGlobal = globalThis as unknown as { __medoraReviews?: ReviewStore };
export const reviewStore: ReviewStore = (reviewsGlobal.__medoraReviews ??= new ReviewStore());

/** The live aggregate for one doctor, from the shared store's rows. */
export function reviewAggregate(doctorId: string): ReviewAggregate {
  return reviewStore.aggregate(doctorId);
}
