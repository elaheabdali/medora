import { NextResponse } from "next/server";
import { z } from "zod";
import { completeVisit } from "@/lib/staff";
import { presentStaffAppointment, requireRoleUser, staffErrorResponse } from "@/server/staff-api";

/**
 * POST /api/doctor/appointments/:id/complete
 * The appointment's own doctor completes the visit and may write its
 * prescription in the same call. The prescription lands in the
 * RecordStore — the exact record the patient reads in their medical
 * record — and the patient is notified (visit_completed, plus
 * prescription_ready when a prescription was written). Completing a
 * cancelled appointment is a 409 (already_cancelled); another doctor's
 * appointment is 403 (not_owner / tenant_access_denied).
 */

const localized = z.object({ fa: z.string().min(1).max(200), en: z.string().min(1).max(200) }).strict();

const bodySchema = z
  .object({
    prescription: z
      .object({
        items: z
          .array(
            z
              .object({
                name: localized,
                dosage: z.string().min(1).max(100),
                instructions: localized,
              })
              .strict(),
          )
          .min(1)
          .max(20),
        notes: localized,
      })
      .strict()
      .optional(),
  })
  .strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const raw = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const result = completeVisit(auth.user, id, parsed.data.prescription);
    return NextResponse.json({
      appointment: presentStaffAppointment(result.appointment),
      prescription: result.prescription ?? null,
    });
  } catch (error) {
    const response = staffErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
