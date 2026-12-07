import { NextResponse } from "next/server";
import { z } from "zod";
import { paymentIntentStore } from "@/lib/payments";
import { billingErrorResponse } from "@/server/billing-api";
import { getPaymentProvider, MockProvider } from "@/server/payments";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  RATE_LIMITS,
} from "@/server/rate-limit";

/**
 * POST /api/payments/mock-decision  { authority, outcome }
 *
 * The simulated gateway page's only job: record the payer's explicit
 * choice on the mock provider, then hand back the callback URL a real
 * gateway would have redirected to — same path, same parameters
 * (Authority, Status, and the amount the gateway itself recorded at
 * request time). The callback route cannot tell the difference, which
 * is the point: one code path for both providers.
 */
const bodySchema = z
  .object({
    authority: z.string().min(1).max(128),
    outcome: z.enum(["success", "fail"]),
  })
  .strict();

export async function POST(req: Request) {
  // Phase 8: per-IP limiter — the mock decision is a money endpoint
  // (it drives the callback that settles a payment).
  const limit = checkRateLimit("payment-start", clientIp(req), RATE_LIMITS.paymentStart);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const provider = getPaymentProvider();
  if (!(provider instanceof MockProvider)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    provider.setOutcome(parsed.data.authority, parsed.data.outcome);
    const intent = paymentIntentStore.getByAuthority(parsed.data.authority);
    const amount = provider.amountFor(parsed.data.authority);
    if (!intent || amount === undefined) {
      return NextResponse.json({ error: "unknown_authority" }, { status: 404 });
    }
    const status = parsed.data.outcome === "success" ? "OK" : "NOK";
    const callbackUrl = `/api/payments/callback?Authority=${encodeURIComponent(parsed.data.authority)}&Status=${status}&Amount=${amount}`;
    return NextResponse.json({ callbackUrl });
  } catch (error) {
    const response = billingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
