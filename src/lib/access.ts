import type { Role } from "./users";

/**
 * Pure role-access decisions, shared by the server guard (which turns a
 * decision into a redirect) and unit tests (which assert the decisions).
 */

export type AccessDecision =
  | { action: "allow" }
  | { action: "login" }
  | { action: "own-panel"; role: Role };

export function decideAccess(
  session: { role: Role } | undefined,
  requiredRole: Role,
): AccessDecision {
  if (!session) return { action: "login" };
  if (session.role !== requiredRole) return { action: "own-panel", role: session.role };
  return { action: "allow" };
}
