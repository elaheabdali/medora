import { CLINICS, DOCTORS } from "./seed";
import { EMPTY_FILTERS, type Doctor, type DoctorFilters, type SortKey } from "./types";

/**
 * Doctor discovery logic — shared by the /doctors page (server) and unit
 * tests. Everything here is pure and takes `now` explicitly so behaviour
 * (earliest slot, past-slot filtering) is deterministic under test.
 */

export interface Slot {
  date: Date;
  time: string;
}

/** Deterministic pseudo-random: same doctor+date+time always agrees. */
function hashCode(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function isBooked(doctor: Doctor, dateKey: string, time: string): boolean {
  // Roughly 1 in 3 slots is pre-booked, seeded per doctor for variety.
  return hashCode(`${doctor.id}|${dateKey}|${time}|${doctor.bookedSeed}`) % 3 === 0;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function slotDateTime(date: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return d;
}

/**
 * All free slots for a doctor over the next `days` days, chronological.
 * Past times on the current day are excluded.
 */
export function getAvailableSlots(doctor: Doctor, now: Date, days = 14): Slot[] {
  const slots: Slot[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = new Date(now);
    day.setDate(now.getDate() + offset);
    const schedule = doctor.weeklySchedule.find((s) => s.weekday === day.getDay());
    if (!schedule) continue;
    for (const time of schedule.slots) {
      const when = slotDateTime(day, time);
      if (when <= now) continue;
      if (isBooked(doctor, dateKey(day), time)) continue;
      slots.push({ date: when, time });
    }
  }
  return slots.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** The doctor's next free slot, or null when fully booked in the window. */
export function getEarliestSlot(doctor: Doctor, now: Date): Slot | null {
  return getAvailableSlots(doctor, now)[0] ?? null;
}

/** Free slots grouped by calendar day, for the detail-page preview. */
export function getSlotsByDay(doctor: Doctor, now: Date, days = 7): { date: Date; times: string[] }[] {
  const slots = getAvailableSlots(doctor, now, days);
  const byDay = new Map<string, { date: Date; times: string[] }>();
  for (const slot of slots) {
    const key = dateKey(slot.date);
    const entry = byDay.get(key) ?? { date: slot.date, times: [] };
    entry.times.push(slot.time);
    byDay.set(key, entry);
  }
  return [...byDay.values()];
}

function matchesQuery(doctor: Doctor, q: string): boolean {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const clinic = CLINICS.find((c) => c.id === doctor.clinicId);
  const haystacks = [
    doctor.name.fa,
    doctor.name.en,
    clinic?.name.fa ?? "",
    clinic?.name.en ?? "",
  ].map((s) => s.toLowerCase());
  return haystacks.some((s) => s.includes(needle));
}

export function filterDoctors(doctors: Doctor[], filters: DoctorFilters): Doctor[] {
  return doctors.filter((doctor) => {
    if (!matchesQuery(doctor, filters.q)) return false;
    if (filters.specialty && doctor.specialtyId !== filters.specialty) return false;
    if (filters.city && doctor.cityId !== filters.city) return false;
    if (filters.insurance && !doctor.insurances.includes(filters.insurance)) return false;
    if (filters.visitType !== "all" && !doctor.visitTypes.includes(filters.visitType)) return false;
    return true;
  });
}

export function sortDoctors(doctors: Doctor[], sort: SortKey, now: Date): Doctor[] {
  const sorted = [...doctors];
  switch (sort) {
    case "rating":
      return sorted.sort((a, b) => b.rating - a.rating || b.reviewsCount - a.reviewsCount);
    case "fee-asc":
      return sorted.sort((a, b) => a.feeToman - b.feeToman);
    case "fee-desc":
      return sorted.sort((a, b) => b.feeToman - a.feeToman);
    case "earliest":
    default: {
      const earliest = new Map(sorted.map((d) => [d.id, getEarliestSlot(d, now)?.date.getTime() ?? Infinity]));
      return sorted.sort((a, b) => (earliest.get(a.id) ?? Infinity) - (earliest.get(b.id) ?? Infinity));
    }
  }
}

export function searchDoctors(filters: DoctorFilters, now: Date): Doctor[] {
  return sortDoctors(filterDoctors(DOCTORS, filters), filters.sort, now);
}

const SORT_KEYS: SortKey[] = ["earliest", "rating", "fee-asc", "fee-desc"];

/** Parse + validate filters from URL search params (the page's source of truth). */
export function parseFilters(params: Record<string, string | string[] | undefined>): DoctorFilters {
  const get = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : "";
  };
  const sort = get("sort") as SortKey;
  const visitType = get("visit");
  return {
    q: get("q"),
    specialty: get("specialty"),
    city: get("city"),
    insurance: get("insurance"),
    visitType: visitType === "in-person" || visitType === "online" ? visitType : "all",
    sort: SORT_KEYS.includes(sort) ? sort : EMPTY_FILTERS.sort,
  };
}

/** Serialise filters back to a query string (omitting defaults). */
export function filtersToQuery(filters: DoctorFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.specialty) params.set("specialty", filters.specialty);
  if (filters.city) params.set("city", filters.city);
  if (filters.insurance) params.set("insurance", filters.insurance);
  if (filters.visitType !== "all") params.set("visit", filters.visitType);
  if (filters.sort !== EMPTY_FILTERS.sort) params.set("sort", filters.sort);
  const query = params.toString();
  return query ? `?${query}` : "";
}
