/**
 * Medora domain types (Phase 1 — seed-backed, no database yet).
 * Clinics are tenants: every doctor belongs to exactly one clinic, and
 * later phases scope all data access by clinicId.
 */

export type LocalizedText = { fa: string; en: string };

export type VisitType = "in-person" | "online";

export interface Clinic {
  id: string;
  name: LocalizedText;
  cityId: string;
  city: LocalizedText;
  address: LocalizedText;
  phone: string;
  rating: number;
  /** Insurance ids (from the INSURANCES list) this clinic accepts. */
  insurances: string[];
}

export interface Specialty {
  id: string;
  name: LocalizedText;
  /** Lucide icon name key used by the UI to pick an icon. */
  icon: string;
}

export interface DaySchedule {
  /** JavaScript weekday: 0 = Sunday … 6 = Saturday. */
  weekday: number;
  /**
   * Working hours for the day (Phase 3 working-hours model): the clinic is
   * open from `start` to `end` local time and sees one patient every
   * `slotMinutes`. Both are null on a day off.
   */
  start: string | null;
  end: string | null;
  slotMinutes: number;
  /**
   * Local "HH:MM" slot start times derived from the working hours above
   * (start, start+slotMinutes, … < end). Empty = day off. Kept on the
   * record so display code and the booking engine share one derivation.
   */
  slots: string[];
}

export interface Doctor {
  id: string;
  name: LocalizedText;
  specialtyId: string;
  clinicId: string;
  cityId: string;
  city: LocalizedText;
  insurances: string[];
  visitTypes: VisitType[];
  /**
   * No rating fields live on the record: every displayed review
   * number comes from the real review rows (see lib/reviews.ts
   * `reviewAggregate`), never from a seeded counter.
   */
  /** Visit fee in Toman (integer money, never floats). */
  feeToman: number;
  experienceYears: number;
  bio: LocalizedText;
  /** Optional photo URL; the UI falls back to an initials avatar. */
  photoUrl?: string;
  weeklySchedule: DaySchedule[];
  /**
   * Phase 5: a deactivated doctor disappears from public discovery and
   * cannot be booked, while their existing appointments remain untouched.
   * Absent means active (all Phase 1 seed doctors are active).
   */
  active?: boolean;
  /**
   * Legacy Phase 1 seed field (drove the pseudo-booked preview pattern).
   * Kept in the seed shape; Phase 3 availability comes from the real
   * appointment store instead (see lib/booking.ts).
   */
  bookedSeed: number;
}

export type SortKey = "earliest" | "rating" | "fee-asc" | "fee-desc";

export interface DoctorFilters {
  q: string;
  specialty: string;
  city: string;
  insurance: string;
  visitType: "all" | VisitType;
  sort: SortKey;
}

export const EMPTY_FILTERS: DoctorFilters = {
  q: "",
  specialty: "",
  city: "",
  insurance: "",
  visitType: "all",
  sort: "earliest",
};
