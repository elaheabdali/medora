import { NextResponse } from "next/server";
import { presentSummary, requireRoomParty } from "@/server/visit-api";

/**
 * GET /api/visits/:id/summary — the post-visit summary for one of the
 * two parties: room status, live/ended timestamps, the call duration,
 * the full chat transcript (read-only) and the prescription once the
 * doctor has written it through the Phase 5 completion path. Access is
 * the room party check — nobody else can read a visit's transcript.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  return NextResponse.json(presentSummary(ctx));
}
