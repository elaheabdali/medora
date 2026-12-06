import { NextResponse } from "next/server";
import { notifyVisitStarted } from "@/lib/patient-seed";
import { visitRoomStore } from "@/lib/visit";
import { presentRoom, requireRoomParty, visitErrorResponse } from "@/server/visit-api";

/**
 * POST /api/visits/:id/join — the caller joins the room on their own
 * side (derived from the session + appointment, never the body). The
 * join window is enforced by the store: before the window → 409
 * `too_early`; a completed/cancelled appointment → 409 `wrong_state`.
 * The join that takes the room live notifies the patient exactly once
 * (`visit_started`).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  try {
    const { wentLive } = visitRoomStore.join(ctx.appointment, ctx.side);
    if (wentLive) notifyVisitStarted(ctx.appointment);
    return NextResponse.json(presentRoom(ctx));
  } catch (error) {
    const response = visitErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
