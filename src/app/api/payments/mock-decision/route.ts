import { NextResponse } from "next/server";
import { z } from "zod";
import { billingErrorResponse } from "@/server/billing-api";
import { findIntentByAuthority, flushDbWrites } from "@/server/db-sync";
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
    // Read-through: the decision may land on a different serverless
    // instance than the one that minted the authority.
    const intent = await findIntentByAuthority(parsed.data.authority);
    if (!intent) {
      return NextResponse.json({ error: "unknown_authority" }, { status: 404 });
    }
    provider.setOutcome(parsed.data.authority, parsed.data.outcome);
    // The decision is recorded on the intent (durable) by setOutcome;
    // await the write-through so the callback — possibly on yet
    // another instance — can verify it. The amount comes from the
    // intent, not the provider's per-instance map.
    await flushDbWrites();
    const status = parsed.data.outcome === "success" ? "OK" : "NOK";
    const callbackUrl = `/api/payments/callback?Authority=${encodeURIComponent(parsed.data.authority)}&Status=${status}&Amount=${intent.amount}`;
    return NextResponse.json({ callbackUrl });
  } catch (error) {
    const response = billingErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
