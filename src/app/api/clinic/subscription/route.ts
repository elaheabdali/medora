import { NextResponse } from "next/server";
import { z } from "zod";
import { billingErrorResponse } from "@/server/billing-api";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  RATE_LIMITS,
} from "@/server/rate-limit";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";
import {
  changeOrSubscribe,
  getSubscriptionOverview,
  presentSubscription,
  setSubscriptionAutoRenew,
} from "@/server/payments-service";

/**
 * Clinic subscription (secretary, own clinic only — the clinic is
 * derived from the secretary's record; a `clinicId` in the body naming
 * another clinic is rejected, never honoured).
 *
 * GET   — overview: current subscription (lazily evaluated), per-plan
 *         pro-rated quotes, doctor usage vs the plan cap.
 * POST  — { planId, locale? }: subscribe or change plan. Answers
 *         either { applied: true, quote } for a zero-charge change, or
 *         { payUrl, quote } for the gateway trip; the callback applies
 *         exactly the quote captured at this moment.
 * PATCH — { autoRenew }: toggle auto-renew on the own subscription.
 */

export async function GET() {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  try {
    const overview = getSubscriptionOverview(auth.user);
    return NextResponse.json({
      clinicId: overview.clinicId,
      subscription: overview.subscription,
      doctorsUsed: overview.doctorsUsed,
      quotes: overview.quotes.map((q) => ({
        plan: { id: q.plan.id, name: q.plan.name, priceToman: q.plan.priceToman, doctorCap: q.plan.doctorCap },
        action: q.action,
        unusedCredit: q.unusedCredit,
        charge: q.charge,
        excessCredit: q.excessCredit,
        remainingDays: q.remainingDays,
        totalDays: q.totalDays,
      })),
    });
  } catch (error) {
    return respondError(error);
  }
}

const postSchema = z
  .object({
    planId: z.string().min(1),
    locale: z.enum(["fa", "en"]).optional(),
    clinicId: z.string().optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  // Phase 8: per-IP limiter on subscription purchases/changes (money).
  const limit = checkRateLimit("subscription", clientIp(req), RATE_LIMITS.subscription);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    if (parsed.data.clinicId !== undefined && parsed.data.clinicId !== auth.user.clinicId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const origin = new URL(req.url).origin;
    const result = await changeOrSubscribe(auth.user, parsed.data.planId, parsed.data.locale ?? "fa", origin);
    if (result.kind === "applied") {
      return NextResponse.json({
        applied: true,
        quote: result.quote,
        subscription: presentSubscription(result.subscription),
      });
    }
    return NextResponse.json({
      payUrl: result.payUrl,
      authority: result.intent.authority,
      amount: result.intent.amount,
      quote: {
        unusedCredit: result.quote.unusedCredit,
        charge: result.quote.charge,
        excessCredit: result.quote.excessCredit,
        remainingDays: result.quote.remainingDays,
        totalDays: result.quote.totalDays,
      },
    });
  } catch (error) {
    return respondError(error);
  }
}

const patchSchema = z
  .object({
    autoRenew: z.boolean(),
    clinicId: z.string().optional(),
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
    if (parsed.data.clinicId !== undefined && parsed.data.clinicId !== auth.user.clinicId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const updated = setSubscriptionAutoRenew(auth.user, parsed.data.autoRenew);
    return NextResponse.json({ subscription: presentSubscription(updated) });
  } catch (error) {
    return respondError(error);
  }
}

function respondError(error: unknown): NextResponse {
  const billing = billingErrorResponse(error);
  if (billing) return billing;
  const staff = staffErrorResponse(error);
  if (staff) return staff;
  throw error;
}
