import { NextResponse } from "next/server";
import { PatientDomainError } from "@/lib/patient";

/**
 * Shared helpers for the Phase 4 patient APIs: the PatientDomainError →
 * HTTP status mapping (the routes reuse `requirePatient` from
 * ./booking-api for session + role checks). Bodies always carry the
 * stable machine-readable `error` code so the client can localise.
 */

const ERROR_STATUS: Record<string, number> = {
  invalid_national_code: 400,
  invalid_birth_date: 400,
  invalid_input: 400,
  unsupported_type: 422,
  file_too_large: 422,
  empty_file: 422,
  size_mismatch: 422,
  data_url_mismatch: 422,
  not_found: 404,
  not_owner: 403,
};

export function patientErrorResponse(error: unknown): NextResponse | undefined {
  if (error instanceof PatientDomainError) {
    return NextResponse.json({ error: error.code }, { status: ERROR_STATUS[error.code] ?? 400 });
  }
  // Structural fallback: the patient stores are globalThis-pinned and
  // may belong to another Next.js module layer whose PatientDomainError
  // class is a distinct copy (see lib/patient.ts).
  if (error instanceof Error && error.name === "PatientDomainError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in ERROR_STATUS) {
      return NextResponse.json({ error: code }, { status: ERROR_STATUS[code] });
    }
  }
  return undefined;
}
