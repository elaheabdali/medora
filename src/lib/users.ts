import type { LocalizedText } from "./types";

/**
 * Medora users and roles (Phase 2 — seed-backed, in-memory; a real user
 * store arrives with Prisma/Neon in Phase 8).
 *
 * Tenancy: clinic = tenant. Doctors and secretaries are bound to exactly
 * one clinic via `clinicId`; the platform admin is cross-tenant (no
 * clinicId); patients are not tenant-bound.
 */

export type Role = "patient" | "doctor" | "secretary" | "admin";

export interface User {
  id: string;
  phone: string;
  role: Role;
  name: LocalizedText;
  /** Tenant binding for doctor/secretary users. Absent for patient/admin. */
  clinicId?: string;
  /** For doctor users, the seed doctor profile they sign in as. */
  doctorId?: string;
}

export const USERS: User[] = [
  {
    id: "u_patient",
    phone: "09120000001",
    role: "patient",
    name: { fa: "نگار کریمی", en: "Negar Karimi" },
  },
  {
    // Phase 10: a second demo patient — a waitlist is a queue, so the
    // E2E waitlist test needs one patient to fill a day and another
    // to wait for it. Deliberately NOT in DEMO_ACCOUNTS, so the login
    // page keeps its four one-click buttons; this account signs in
    // through the manual OTP form (demo code shown on the page).
    id: "u_patient2",
    phone: "09120000005",
    role: "patient",
    name: { fa: "کیان احمدی", en: "Kian Ahmadi" },
  },
  {
    id: "u_doctor",
    phone: "09120000002",
    role: "doctor",
    name: { fa: "دکتر سارا محمدی", en: "Dr. Sara Mohammadi" },
    clinicId: "pars-clinic",
    doctorId: "dr-sara-mohammadi",
  },
  {
    id: "u_secretary",
    phone: "09120000003",
    role: "secretary",
    name: { fa: "مریم رضایی", en: "Maryam Rezaei" },
    clinicId: "pars-clinic",
  },
  {
    id: "u_admin",
    phone: "09120000004",
    role: "admin",
    name: { fa: "مدیر پلتفرم", en: "Platform Admin" },
  },
];

/** One-click demo accounts shown on the login page (order matters). */
export const DEMO_ACCOUNTS: { role: Role; phone: string }[] = [
  { role: "patient", phone: "09120000001" },
  { role: "doctor", phone: "09120000002" },
  { role: "secretary", phone: "09120000003" },
  { role: "admin", phone: "09120000004" },
];

export function findUserByPhone(phone: string): User | undefined {
  return USERS.find((u) => u.phone === phone);
}

export function findUserById(id: string): User | undefined {
  return USERS.find((u) => u.id === id);
}
