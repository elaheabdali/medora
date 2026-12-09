import { NextResponse } from "next/server";
import { z } from "zod";
import { getDoctor } from "@/lib/seed";
import { MAX_COMMENT_LENGTH, ReviewError, reviewAggregate, reviewStore, type DoctorReview, type ReviewErrorCode } from "@/lib/reviews";
import { findUserById } from "@/lib/users";

/**
 * Shared helpers for the Phase 10 review API routes.
 *
 * The Zod schemas live here (not inside the route files) so the
 * validation is unit-testable without HTTP — the same parse that
 * rejects a bad body in production is what the tests exercise.
 */

export const reviewBodySchema = z
  .object({
    appointmentId: z.string().min(1).max(100),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(MAX_COMMENT_LENGTH).optional(),
  })
  .strict();

export type ReviewBody = z.infer<typeof reviewBodySchema>;

/** Parse a review request body; undefined when it fails validation. */
export function parseReviewBody(raw: unknown): ReviewBody | undefined {
  const parsed = reviewBodySchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

const REVIEW_ERROR_STATUS: Record<ReviewErrorCode, number> = {
  not_found: 404,
  not_owner: 403,
  not_completed: 409,
  already_reviewed: 409,
  invalid_rating: 400,
  invalid_comment: 400,
};

/** Recognise a ReviewError structurally (module-layer copies — see lib/seed.ts). */
export function reviewErrorCode(error: unknown): ReviewErrorCode | undefined {
  if (error instanceof ReviewError) return error.code;
  if (error instanceof Error && error.name === "ReviewError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in REVIEW_ERROR_STATUS) return code as ReviewErrorCode;
  }
  return undefined;
}

export function reviewErrorResponse(error: unknown): NextResponse | undefined {
  const code = reviewErrorCode(error);
  if (code) {
    return NextResponse.json({ error: code }, { status: REVIEW_ERROR_STATUS[code] });
  }
  return undefined;
}

/** One review for the public list (patient names come from the user record). */
export function presentReview(review: DoctorReview): {
  id: string;
  rating: number;
  comment: string;
  patientName: { fa: string; en: string };
  createdAt: number;
} {
  const user = findUserById(review.patientId);
  return {
    id: review.id,
    rating: review.rating,
    comment: review.comment,
    patientName: user?.name ?? { fa: "", en: "" },
    createdAt: review.createdAt,
  };
}

/**
 * One review for the SIGNED-IN patient's own list: the public shape
 * plus the appointment id, so "My appointments" can mark each
 * completed visit as reviewed. The public doctor list deliberately
 * omits the appointment id (presentReview stays minimal there).
 */
export function presentPatientReview(review: DoctorReview): ReturnType<typeof presentReview> & { appointmentId: string } {
  return { ...presentReview(review), appointmentId: review.appointmentId };
}

/**
 * The doctor's review page data: the live aggregate computed from
 * the real review rows (see lib/reviews.ts — header count, summary
 * count and distribution total all come from this one aggregate),
 * the public review list, and — when a patient is signed in — the
 * completed visits they may still review with this doctor.
 */
export function presentDoctorReviews(
  doctorId: string,
  patientId?: string,
): { doctorId: string; average: number | null; count: number; reviews: ReturnType<typeof presentReview>[]; myReviewable: { appointmentId: string; dateKey: string; time: string }[] } | { error: "not_found" } {
  const doctor = getDoctor(doctorId);
  if (!doctor) return { error: "not_found" };
  const agg = reviewAggregate(doctorId);
  return {
    doctorId,
    average: agg.average,
    count: agg.count,
    reviews: reviewStore.listForDoctor(doctorId).map(presentReview),
    myReviewable: patientId ? reviewStore.reviewableAppointments(patientId, doctorId) : [],
  };
}
