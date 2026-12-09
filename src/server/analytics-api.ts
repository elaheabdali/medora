import { appointmentStore } from "@/lib/booking";
import { computeClinicAnalytics, parseAnalyticsDays, type ClinicAnalytics } from "@/lib/analytics";
import { paymentLedger } from "@/lib/payments";
import { DOCTORS } from "@/lib/seed";
import { requireSecretaryClinicId } from "@/lib/staff";
import type { User } from "@/lib/users";

/**
 * Shared helpers for the Phase 10 clinic analytics route.
 *
 * Scope follows the tenant rule: a secretary sees exactly their own
 * clinic (from their record, never from the request); a platform
 * admin names the clinic explicitly. The numbers come from
 * computeClinicAnalytics — real appointments + ledger + schedules.
 */

/** Resolve which clinic the caller may read analytics for. */
export function analyticsClinicId(user: User, requestedClinicId: string | null): string | { error: "forbidden" | "invalid_input" } {
  if (user.role === "admin") {
    if (!requestedClinicId) return { error: "invalid_input" };
    return requestedClinicId;
  }
  if (user.role !== "secretary") return { error: "forbidden" };
  return requireSecretaryClinicId(user);
}

/** Run the aggregation for one clinic over the requested window. */
export function presentClinicAnalytics(clinicId: string, daysParam: string | null, now: Date = new Date()): ClinicAnalytics {
  return computeClinicAnalytics({
    clinicId,
    days: parseAnalyticsDays(daysParam),
    now,
    appointments: appointmentStore.all(),
    ledger: paymentLedger.all(),
    doctors: DOCTORS,
  });
}
