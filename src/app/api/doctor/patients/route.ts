import { NextResponse } from "next/server";
import { doctorPatients, requireDoctorProfile } from "@/lib/staff";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * GET /api/doctor/patients
 * Distinct patients with appointments with the signed-in doctor, with
 * visit counts and last visit — computed from the doctor's own
 * appointments only.
 */
export async function GET() {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  try {
    const doctor = requireDoctorProfile(auth.user);
    return NextResponse.json({ patients: doctorPatients(doctor.id) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
