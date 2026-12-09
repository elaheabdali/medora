import { formatSseEvent, notificationStore } from "@/lib/patient";
import { ensurePatientSeed, ensureUpcomingReminder } from "@/lib/patient-seed";
import { requirePatient } from "@/server/booking-api";
import { refreshNotificationsForPatient } from "@/server/db-sync";

/**
 * Server-Sent Events stream for the signed-in patient's notifications.
 *
 * Transport choice (mirrors Qestino Phase 6): notifications are one-way
 * (server → client), so SSE is the right tool — plain HTTP, native
 * EventSource auto-reconnect, no upgrade handshake. The stream is a
 * live hint; the persisted feed (GET /api/patient/notifications) is the
 * source of truth, so a missed event is never a lost notification.
 *
 * Protocol: an initial { type: "init", unread, notifications } event
 * (after delivering the deduplicated next-appointment reminder, so a
 * fresh connect demonstrates it), then { type: "notification",
 * notification, unread } per new event, and a `: ping` heartbeat every
 * 25s so proxies do not idle the connection out.
 *
 * Limitation (documented, like the rest of the demo data layer): the
 * pub/sub is in-process memory, so events only reach subscribers on
 * the same instance. Phase 8 replaces the store with the database.
 */

export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;

export async function GET(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const patientId = auth.user.id;
  ensurePatientSeed();
  // Read-through (same as the feed GET): refresh the patient's rows
  // from Neon before the reminder check, so a reconnect never mints
  // a second copy of a reminder another instance already persisted.
  await refreshNotificationsForPatient(patientId);
  ensureUpcomingReminder(patientId);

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

      sendEvent({
        type: "init",
        unread: notificationStore.countUnread(patientId),
        notifications: notificationStore.listForPatient(patientId, 20),
      });

      const unsubscribe = notificationStore.subscribe(patientId, (notification) => {
        sendEvent({ type: "notification", notification, unread: notificationStore.countUnread(patientId) });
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
