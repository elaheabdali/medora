import { NextResponse } from "next/server";
import { getSession } from "@/server/auth";
import { requirePatient } from "@/server/booking-api";
import { checkRateLimit, clientIp, RATE_LIMITS, rateLimitedResponse } from "@/server/rate-limit";
import { parseReviewBody, presentDoctorReviews, presentReview, reviewErrorResponse } from "@/server/reviews-api";
import { reviewStore } from "@/lib/reviews";

/**
 * Doctor reviews.
 * GET  — public: live aggregate + newest-first review list. When a
 *        patient is signed in, also the completed visits they may
 *        still review with this doctor.
 * POST — patient-only, rate-limited: one verified review per
 *        completed visit (eligibility lives in lib/reviews.ts).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const data = presentDoctorReviews(id, session?.userId);
  if ("error" in data) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(data);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const limit = checkRateLimit("reviews", `${clientIp(req)}:${auth.user.id}`, RATE_LIMITS.reviews);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const { id } = await params;
  const parsed = parseReviewBody(await req.json().catch(() => null));
  if (!parsed) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const review = reviewStore.add(
      {
        doctorId: id,
        patientId: auth.user.id,
        appointmentId: parsed.appointmentId,
        rating: parsed.rating,
        comment: parsed.comment,
      },
      new Date(),
    );
    const data = presentDoctorReviews(id);
    return NextResponse.json(
      {
        review: presentReview(review),
        average: "error" in data ? undefined : data.average,
        count: "error" in data ? undefined : data.count,
      },
      { status: 201 },
    );
  } catch (error) {
    const response = reviewErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
