import { NextResponse } from "next/server";
import { z } from "zod";
import { BLOOD_TYPES, profileStore, type ProfilePatch } from "@/lib/patient";
import { ensurePatientSeed } from "@/lib/patient-seed";
import { requirePatient } from "@/server/booking-api";
import { patientErrorResponse } from "@/server/patient-api";

/**
 * Patient profile API.
 * GET   — the signed-in patient's own profile.
 * PATCH — validated partial update (React Hook Form + Zod on the client,
 *         the same rules re-checked on the server via the profile store,
 *         including the Iranian national-code checksum).
 */

export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const profile = profileStore.get(auth.user.id);
  if (!profile) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ profile });
}

const patchSchema = z
  .object({
    fullName: z
      .object({ fa: z.string().min(1).max(120), en: z.string().min(1).max(120) })
      .strict()
      .optional(),
    nationalCode: z.string().regex(/^\d{10}$/).optional(),
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    gender: z.enum(["female", "male", "other", ""]).optional(),
    bloodType: z.enum([...BLOOD_TYPES, ""]).optional(),
    allergies: z.string().max(500).optional(),
    medicalNotes: z.string().max(1000).optional(),
  })
  .strict();

export async function PATCH(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const profile = profileStore.update(auth.user.id, parsed.data as ProfilePatch);
    return NextResponse.json({ profile });
  } catch (error) {
    const response = patientErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
