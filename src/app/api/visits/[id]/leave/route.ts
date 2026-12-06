import { NextResponse } from "next/server";
import { visitRoomStore } from "@/lib/visit";
import { presentRoom, requireRoomParty } from "@/server/visit-api";

/**
 * POST /api/visits/:id/leave — the caller leaves the room. Leaving is
 * presence only: it never ends the visit and never touches the
 * appointment; the other party sees the room fall back to `waiting`
 * (or `scheduled` when the room empties).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  visitRoomStore.leave(id, ctx.side);
  return NextResponse.json(presentRoom(ctx));
}
