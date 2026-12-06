import { NextResponse } from "next/server";
import { ensurePatientSeed } from "@/lib/patient-seed";
import { presentRoom, requireRoomParty } from "@/server/visit-api";

/**
 * GET /api/visits/:id — the room state for one of the visit's two
 * parties: appointment summary, the caller's side, the join window and
 * the room view (presence, status, chat transcript so far). Anyone who
 * is not the appointment's own patient or own doctor gets 403; an
 * in-person appointment has no room (409 not_online); an unknown id is
 * 404; no session is 401.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  ensurePatientSeed();
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  return NextResponse.json(presentRoom(ctx));
}
