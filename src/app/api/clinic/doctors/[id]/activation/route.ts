import { NextResponse } from "next/server";
import { z } from "zod";
import { setClinicDoctorActive } from "@/lib/staff";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * POST /api/clinic/doctors/:id/activation  { active: boolean }
 * Deactivate/reactivate one of the secretary's own clinic's doctors.
 * A deactivated doctor disappears from public discovery and cannot be
 * booked; their existing appointments remain untouched. A doctor of
 * another clinic is rejected (403 tenant_access_denied).
 */

const bodySchema = z.object({ active: z.boolean() }).strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const doctor = setClinicDoctorActive(auth.user, id, parsed.data.active);
    return NextResponse.json({ doctor: { id: doctor.id, active: doctor.active !== false } });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
