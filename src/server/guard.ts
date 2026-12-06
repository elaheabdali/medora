import { redirect } from "next/navigation";
import { decideAccess } from "@/lib/access";
import type { Role } from "@/lib/users";
import { roleHome } from "@/i18n/routing";
import { getSession, type Session } from "./auth";

/**
 * Server-side role guard used by the panel pages.
 * Not signed in -> /login. Signed in with a different role -> own panel.
 * (Middleware cannot do this: the session cookie is HMAC-verified here,
 * in the Node runtime, not at the edge.)
 */
export async function requireRole(locale: string, role: Role): Promise<Session> {
  const session = await getSession();
  const decision = decideAccess(session, role);
  if (decision.action === "login") redirect(`/${locale}/login`);
  if (decision.action === "own-panel") redirect(`/${locale}${roleHome[decision.role]}`);
  return session as Session;
}

/** Any signed-in user (no specific role), or redirect to /login. */
export async function requireSession(locale: string): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(`/${locale}/login`);
  return session;
}
