import { NextResponse } from "next/server";
import { requirePatient } from "@/server/booking-api";
import { presentWaitlistEntry, waitlistErrorResponse } from "@/server/waitlist-api";
import { waitlistStore } from "@/lib/waitlist";

/** DELETE /api/waitlist/:id — leave the queue (owner only). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const entry = waitlistStore.leave(id, auth.user.id);
    return NextResponse.json({ entry: presentWaitlistEntry(entry) });
  } catch (error) {
    const response = waitlistErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
