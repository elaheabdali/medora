import { formatSseEvent } from "@/lib/patient";
import { toRoomView, visitRoomStore } from "@/lib/visit";
import { presentRoom, requireRoomParty } from "@/server/visit-api";

/**
 * Room-scoped SSE stream (Phase 7) — the Phase 4 notifications pattern
 * narrowed to a single room.
 *
 * Why a room stream and not the patient notification stream: a room
 * has exactly two subscribers (the visit's patient and doctor), its
 * events are presence + chat rather than patient-feed notifications,
 * and the doctor has no notification feed at all. One stream per room
 * keeps the fan-out scoped to the two parties who are allowed to see
 * it — the party check runs before the stream opens, so nobody else
 * can subscribe to a room's events.
 *
 * Protocol: an initial { type: "init", ...roomPayload } event, then
 * { type: "room", room } on every presence/status transition and
 * { type: "message", message, room } per chat message, plus a `: ping`
 * heartbeat every 25s. The stream is a live hint; the persisted room
 * state (GET /api/visits/:id) is the source of truth on reconnect.
 *
 * Limitation (documented, like the rest of the demo data layer): the
 * pub/sub is in-process memory, so events only reach subscribers on
 * the same instance. Phase 8 replaces the store with the database.
 */

export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoomParty(id);
  if ("response" in ctx) return ctx.response;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const sendEvent = (payload: unknown) => send(formatSseEvent(payload));

      sendEvent({ type: "init", ...presentRoom(ctx) });

      const unsubscribe = visitRoomStore.subscribe(id, (event) => {
        if (event.type === "message") {
          sendEvent({ type: "message", message: event.message, room: event.room });
        } else {
          sendEvent({ type: "room", room: toRoomView(visitRoomStore.ensure(id)) });
        }
      });

      const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed by the runtime.
        }
      };
      req.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
