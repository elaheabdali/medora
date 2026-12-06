import { NextResponse } from "next/server";
import { documentStore } from "@/lib/patient";
import { ensurePatientSeed } from "@/lib/patient-seed";
import { requirePatient } from "@/server/booking-api";
import { patientErrorResponse } from "@/server/patient-api";

/**
 * DELETE /api/patient/documents/:id
 * Deletes one of the signed-in patient's own documents. Another
 * patient's document id answers 403 (not_owner) from the store.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const { id } = await params;
  try {
    documentStore.remove(id, auth.user.id);
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    const response = patientErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
