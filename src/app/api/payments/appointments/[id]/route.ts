import { NextResponse } from "next/server";
import { z } from "zod";
import { billingErrorResponse } from "@/server/billing-api";
import { requirePatient } from "@/server/booking-api";
import { initiateVisitPayment } from "@/server/payments-service";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  RATE_LIMITS,
} from "@/server/rate-limit";

/**
 * POST /api/payments/appointments/:id
 * Start a visit-fee payment for the signed-in patient's OWN
 * appointment. The amount is derived server-side from the
 * appointment's snapshotted fee — the client sends only a locale.
 * Returns the gateway pay URL (the in-app mock gateway page in demo
 * mode, the Zarinpal sandbox page when configured).
 */
const bodySchema = z
  .object({
    locale: z.enum(["fa", "en"]).optional(),
  })
  .strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  // Phase 8: per-IP limiter on payment initiation.
  const limit = checkRateLimit("payment-start", clientIp(req), RATE_LIMITS.paymentStart);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { id } = await params;
  try {
    const origin = new URL(req.url).origin;
    const { intent, payUrl } = await initiateVisitPayment(auth.user, id, parsed.data.locale ?? "fa", origin);
    return NextResponse.json({
      payUrl,
      authority: intent.authority,
      amount: intent.amount,
      provider: intent.provider,
    });
  } catch (error) {
    const response = billingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
