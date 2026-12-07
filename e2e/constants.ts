export const PORT = 3101;
export const BASE_URL = `http://localhost:${PORT}`;

/** Demo accounts (Phase 2): one-click login on /fa/login. */
export const PHONES = {
  patient: "09120000001",
  doctor: "09120000002",
  secretary: "09120000003",
  admin: "09120000004",
} as const;

export const PATIENT_AUTH = "e2e/.auth/patient.json";
export const DOCTOR_AUTH = "e2e/.auth/doctor.json";
export const SECRETARY_AUTH = "e2e/.auth/secretary.json";

/** The seeded imminent online visit (Phase 7 demo seed). */
export const VISIT_APPOINTMENT_ID = "appt-seed-visit";
/** A completed Sina Clinic visit (Phase 4 history seed) — foreign to the Pars secretary. */
export const SINA_HISTORY_APPOINTMENT_ID = "appt-seed-history-2";
