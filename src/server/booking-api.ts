import { NextResponse } from "next/server";
import { BookingError, type BookingErrorCode } from "@/lib/booking";
import { findUserById, type User } from "@/lib/users";
import { getSession } from "./auth";

/**
 * Shared helpers for the Phase 3 booking API routes: patient auth and the
 * BookingError → HTTP status mapping. Error bodies always carry the
 * stable machine-readable `error` code so the client can localise.
 */

const ERROR_STATUS: Record<BookingErrorCode, number> = {
  slot_taken: 409,
  already_cancelled: 409,
  in_the_past: 400,
  invalid_slot: 400,
  not_working_day: 400,
  invalid_visit_type: 400,
  appointment_past: 400,
  not_found: 404,
  not_owner: 403,
};

export function bookingErrorResponse(error: unknown): NextResponse | undefined {
  if (error instanceof BookingError) {
    return NextResponse.json({ error: error.code }, { status: ERROR_STATUS[error.code] });
  }
  return undefined;
}

/** The signed-in patient, or a ready error response (401 / 403). */
export async function requirePatient(): Promise<{ user: User } | { response: NextResponse }> {
  const session = await getSession();
  if (!session) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const user = findUserById(session.userId);
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (user.role !== "patient") {
    return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { user };
}
