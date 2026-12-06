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
  /** Local "HH:MM" start times offered that day. Empty = day off. */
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
  rating: number;
  reviewsCount: number;
  /** Visit fee in Toman (integer money, never floats). */
  feeToman: number;
  experienceYears: number;
  bio: LocalizedText;
  /** Optional photo URL; the UI falls back to an initials avatar. */
  photoUrl?: string;
  weeklySchedule: DaySchedule[];
  /** Some slots are pre-booked; deterministic per doctor+date+time. */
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
