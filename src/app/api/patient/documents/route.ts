import { NextResponse } from "next/server";
import { z } from "zod";
import { appointmentStore } from "@/lib/booking";
import { documentStore, MAX_DOCUMENT_BYTES, toDocumentMeta } from "@/lib/patient";
import { ensurePatientSeed } from "@/lib/patient-seed";
import { requirePatient } from "@/server/booking-api";
import { patientErrorResponse } from "@/server/patient-api";

/**
 * Patient documents API.
 * GET  — the signed-in patient's own documents (metadata; the data URL
 *        itself stays server-side in list responses).
 * POST — upload one document as a data URL (demo storage, Phase 8 moves
 *        to object storage). Mime/size are validated in the document
 *        store, mirroring Qestino's uploader; an optional appointmentId
 *        must reference one of the patient's own appointments.
 */

export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const documents = documentStore.listForPatient(auth.user.id).map(toDocumentMeta);
  return NextResponse.json({ documents });
}

const uploadSchema = z
  .object({
    kind: z.enum(["lab", "imaging", "other"]),
    name: z.string().min(1).max(200),
    mime: z.string().min(1).max(100),
    // Phase 8: the store's 2 MB cap is now also enforced at the schema
    // boundary (before, an unbounded integer reached the store).
    size: z.number().int().min(1).max(MAX_DOCUMENT_BYTES),
    // A 2 MB payload is ~2.8M base64 chars; cap the string itself too.
    dataUrl: z.string().min(1).max(4_000_000),
    appointmentId: z.string().min(1).max(128).optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const parsed = uploadSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { appointmentId, ...rest } = parsed.data;
  if (appointmentId) {
    const appointment = appointmentStore.getById(appointmentId);
    if (!appointment) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (appointment.patientId !== auth.user.id) {
      return NextResponse.json({ error: "not_owner" }, { status: 403 });
    }
  }
  try {
    const document = documentStore.add({ ...rest, patientId: auth.user.id, appointmentId });
    return NextResponse.json({ document: toDocumentMeta(document) }, { status: 201 });
  } catch (error) {
    const response = patientErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
