import { NextResponse } from "next/server";
import { requirePatient } from "@/server/booking-api";
import { presentPatientReview } from "@/server/reviews-api";
import { reviewStore } from "@/lib/reviews";

/** GET /api/patient/reviews — the signed-in patient's own reviews. */
export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  // Phase 10: the appointment id rides along so "My appointments"
  // can mark each completed visit as reviewed (the public doctor
  // list deliberately omits it — presentReview stays minimal there).
  return NextResponse.json({
    reviews: reviewStore.listForPatient(auth.user.id).map(presentPatientReview),
  });
}
