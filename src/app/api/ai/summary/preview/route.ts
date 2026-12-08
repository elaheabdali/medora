import { NextResponse } from "next/server";
import { z } from "zod";
import { previewAiSummary } from "@/lib/staff";
import { aiErrorResponse } from "@/server/ai-api";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";
import { checkRateLimit, clientIp, RATE_LIMITS, rateLimitedResponse } from "@/server/rate-limit";

/**
 * POST /api/ai/summary/preview — build (but do not store) the AI visit
 * summary for one of the doctor's own appointments, from the raw notes
 * being typed in the complete-visit form plus the draft prescription
 * items. Same ownership and lifecycle checks as completing the visit,
 * so a preview can never leak another doctor's visit. Rate limited
 * like the other AI endpoint (20/min per IP+user).
 */
const localized = z.object({ fa: z.string().max(2000), en: z.string().max(2000) }).strict();

const bodySchema = z
  .object({
    appointmentId: z.string().min(1).max(200),
    notes: localized,
    prescriptionItems: z
      .array(z.object({ name: localized }).strict())
      .max(20)
      .optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requireRoleUser("doctor");
  if ("response" in auth) return auth.response;
  const limit = checkRateLimit("ai-summary", `${clientIp(req)}:${auth.user.id}`, RATE_LIMITS.aiSummary);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const content = previewAiSummary(
      auth.user,
      parsed.data.appointmentId,
      parsed.data.notes,
      parsed.data.prescriptionItems ?? [],
    );
    return NextResponse.json({ summary: content, provider: "demo" });
  } catch (error) {
    const response = staffErrorResponse(error) ?? aiErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
