import { NextResponse } from "next/server";
import { z } from "zod";
import { getClinic } from "@/lib/seed";
import { requireSecretaryClinicId, updateOwnClinicSettings } from "@/lib/staff";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * Clinic settings (secretary, own clinic only).
 * GET   — the secretary's clinic record.
 * PATCH — edit name/address/phone/accepted insurances. The clinic is
 *         derived from the secretary's record; changes are reflected
 *         in discovery and doctor pages on their next read.
 */

function presentClinic(clinicId: string) {
  const clinic = getClinic(clinicId);
  return {
    id: clinic.id,
    name: clinic.name,
    cityId: clinic.cityId,
    city: clinic.city,
    address: clinic.address,
    phone: clinic.phone,
    insurances: clinic.insurances,
  };
}

export async function GET() {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  try {
    const clinicId = requireSecretaryClinicId(auth.user);
    return NextResponse.json({ clinic: presentClinic(clinicId) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

const localized = z.object({ fa: z.string().min(1).max(200), en: z.string().min(1).max(200) }).strict();

const patchSchema = z
  .object({
    clinicId: z.string().optional(),
    name: localized.optional(),
    address: localized.optional(),
    phone: z.string().max(20).optional(),
    insurances: z.array(z.string()).max(10).optional(),
  })
  .strict();

export async function PATCH(req: Request) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const clinicId = requireSecretaryClinicId(auth.user);
    if (parsed.data.clinicId !== undefined && parsed.data.clinicId !== clinicId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const patch = {
      name: parsed.data.name,
      address: parsed.data.address,
      phone: parsed.data.phone,
      insurances: parsed.data.insurances,
    };
    updateOwnClinicSettings(auth.user, patch);
    return NextResponse.json({ clinic: presentClinic(clinicId) });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
