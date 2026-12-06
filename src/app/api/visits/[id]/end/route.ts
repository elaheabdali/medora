import { NextResponse } from "next/server";
import { notifyVisitEnded } from "@/lib/patient-seed";
import { toRoomView, visitRoomStore } from "@/lib/visit";
import { presentRoom, requireRoomParty, visitErrorResponse } from "@/server/visit-api";

/**
 * POST /api/visits/:id/end — the DOCTOR ends the visit. A patient
 * attempting it gets 403 `forbidden`; a room that never went live gets
 * 409 `wrong_state` (there is no visit to wrap up). Ending the call
 * does NOT complete the appointment: the doctor completes it — with
 * the prescription — through the Phase 5 completion endpoint, offered
 * on the room's end screen. The patient is notified (`visit_ended`).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  if (ctx.side !== "doctor") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    const room = visitRoomStore.end(id);
    notifyVisitEnded(ctx.appointment, toRoomView(room).durationMs);
    return NextResponse.json(presentRoom(ctx));
  } catch (error) {
    const response = visitErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
