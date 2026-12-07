/**
 * Server startup hook (Phase 8).
 *
 * When DATABASE_URL is configured, hydrate the in-memory stores from
 * Neon and arm the write-through persistence (see server/db-sync.ts)
 * before the first request is served. With no DATABASE_URL this is a
 * no-op and the app runs exactly as in Phases 1–7. Skipped during the
 * production build so `next build` never needs a database.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (!process.env.DATABASE_URL) return;
  const { initDb } = await import("./server/db-sync");
  await initDb();
}
