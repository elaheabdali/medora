import { PrismaClient } from "@prisma/client";

/**
 * Prisma client (Phase 8).
 *
 * The client is created lazily and ONLY when DATABASE_URL is set: the
 * app must build and run with no DATABASE_URL at all (Vercel has none
 * yet), falling back to the in-memory stores. Constructing a
 * PrismaClient without DATABASE_URL throws, so every access goes
 * through `dbEnabled()` / `getPrisma()` — never a top-level
 * `new PrismaClient()`.
 *
 * The client is pinned to `globalThis` (the same pattern as the
 * in-memory stores) so Next.js production module layers share one
 * instance — and one connection pool — per process.
 */
const prismaGlobal = globalThis as unknown as { __medoraPrisma?: PrismaClient };

export function dbEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/** The shared client, or undefined when no DATABASE_URL is configured. */
export function getPrisma(): PrismaClient | undefined {
  if (!dbEnabled()) return undefined;
  if (!prismaGlobal.__medoraPrisma) {
    prismaGlobal.__medoraPrisma = new PrismaClient();
  }
  return prismaGlobal.__medoraPrisma;
}
