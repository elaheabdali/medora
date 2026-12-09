import { isUpcomingAppointment } from "./patient";

/**
 * Patient panel tabs (Phase 11): the stacked panel page became one
 * very long scroll, so each section now lives in its own tab. The
 * helpers here are pure — the tab container is a thin client wrapper
 * around them — so the tab resolution and the list filters are unit
 * testable without rendering.
 */

export const PATIENT_TABS = [
  "dashboard",
  "appointments",
  "notifications",
  "triage",
  "record",
  "reviews",
  "waitlist",
  "profile",
] as const;

export type PatientTabId = (typeof PATIENT_TABS)[number];

export function isPatientTabId(value: string | null | undefined): value is PatientTabId {
  return (PATIENT_TABS as readonly string[]).includes(value ?? "");
}

/**
 * Which tab a panel URL opens on. An explicit ?tab= wins when it
 * names a real tab; otherwise a payment return (?payment=success or
 * failed — the gateway callback lands back here) opens the
 * appointments tab so its success banner is visible instead of
 * hiding on the dashboard; anything else opens the dashboard.
 */
export function resolvePatientTab(tabParam: string | null, paymentParam: string | null): PatientTabId {
  if (isPatientTabId(tabParam)) return tabParam;
  if (paymentParam === "success" || paymentParam === "failed") return "appointments";
  return "dashboard";
}

export type AppointmentFilter = "upcoming" | "past";

/** Which appointments filter a panel URL opens on. An unknown or missing ?filter= is "upcoming" (the default view). */
export function resolveAppointmentFilter(value: string | null | undefined): AppointmentFilter {
  return value === "past" ? "past" : "upcoming";
}

export interface FilterableAppointment {
  id: string;
  date: string;
  time: string;
  status: "booked" | "checked_in" | "cancelled" | "completed";
}

/** Split the appointment list for the Upcoming / Past filter. */
export function filterAppointments<T extends FilterableAppointment>(
  appointments: readonly T[],
  filter: AppointmentFilter,
  now: Date = new Date(),
): T[] {
  return appointments.filter((a) =>
    filter === "upcoming" ? isUpcomingAppointment(a, now) : !isUpcomingAppointment(a, now),
  );
}

export type NotificationFilter = "all" | "unread" | "read";

/** Which notifications filter a panel URL opens on. An unknown or missing ?filter= is "all" (nothing hidden on first open). */
export function resolveNotificationFilter(value: string | null | undefined): NotificationFilter {
  return value === "unread" || value === "read" ? value : "all";
}

export interface FilterableNotification {
  id: string;
  read: boolean;
}

/** Split the notification feed for the All / Unread / Read filter. */
export function filterNotifications<T extends FilterableNotification>(
  notifications: readonly T[],
  filter: NotificationFilter,
): T[] {
  if (filter === "all") return [...notifications];
  return notifications.filter((n) => (filter === "unread" ? !n.read : n.read));
}
