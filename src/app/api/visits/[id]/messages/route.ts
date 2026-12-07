import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_CHAT_CHARS, visitRoomStore } from "@/lib/visit";
import { requireRoomParty, visitErrorResponse } from "@/server/visit-api";

/**
 * POST /api/visits/:id/messages — post a chat message to the room.
 * Only the visit's two parties can post (the same party resolution as
 * every room route); the text is validated (non-empty after trim, at
 * most MAX_CHAT_CHARS) and the room must be gathering or live —
 * before anyone arrives and after the visit ends the chat is closed
 * (409 `wrong_state`) and the transcript is read-only via the summary.
 * The message is persisted in the room store first, then pushed to the
 * room's SSE subscribers.
 */

const bodySchema = z
  .object({
    text: z.string().min(1).max(MAX_CHAT_CHARS),
  })
  .strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_message" }, { status: 400 });
  }
  try {
    const message = visitRoomStore.postMessage(id, { id: ctx.user.id, role: ctx.side }, parsed.data.text);
    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    const response = visitErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
