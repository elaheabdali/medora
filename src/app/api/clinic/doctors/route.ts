import { NextResponse } from "next/server";
import { z } from "zod";
import { addClinicDoctor, listClinicDoctors, requireSecretaryClinicId } from "@/lib/staff";
import type { Doctor } from "@/lib/types";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * Clinic doctor management (secretary, own clinic only).
 * GET  — the clinic's doctors, active and deactivated.
 * POST — add a doctor to the secretary's clinic. The clinic is derived
 *        from the secretary's record; a `clinicId` in the body naming
 *        another clinic is rejected (403), never honoured. The new
 *        doctor appears in public discovery immediately.
 */

function presentDoctor(doctor: Doctor) {
  return {
    id: doctor.id,
    name: doctor.name,
    specialtyId: doctor.specialtyId,
    clinicId: doctor.clinicId,
    cityId: doctor.cityId,
    insurances: doctor.insurances,
    visitTypes: doctor.visitTypes,
    feeToman: doctor.feeToman,
    experienceYears: doctor.experienceYears,
    active: doctor.active !== false,
  };
}

export async function GET() {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  try {
    const clinicId = requireSecretaryClinicId(auth.user);
    return NextResponse.json({ doctors: listClinicDoctors(clinicId).map(presentDoctor) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

const localized = z.object({ fa: z.string().min(1).max(200), en: z.string().min(1).max(200) }).strict();

const postSchema = z
  .object({
    clinicId: z.string().optional(),
    name: localized,
    specialtyId: z.string().min(1),
    // Phase 8: fee was an unbounded integer at the schema edge; the
    // domain already requires a positive fee — bound it here too.
    feeToman: z.number().int().min(1).max(100_000_000),
    visitTypes: z.array(z.enum(["in-person", "online"])).min(1),
    insurances: z.array(z.string()).max(10).optional(),
    experienceYears: z.number().int().min(0).max(80).optional(),
    bio: localized.optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const clinicId = requireSecretaryClinicId(auth.user);
    if (parsed.data.clinicId !== undefined && parsed.data.clinicId !== clinicId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const doctor = addClinicDoctor(auth.user, parsed.data);
    return NextResponse.json({ doctor: presentDoctor(doctor) }, { status: 201 });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
