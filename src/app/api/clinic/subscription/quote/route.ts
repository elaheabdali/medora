import { NextResponse } from "next/server";
import { z } from "zod";
import { billingErrorResponse } from "@/server/billing-api";
import { requireRoleUser, staffErrorResponse } from "@/server/staff-api";
import { quotePlanChange } from "@/server/payments-service";

/**
 * POST /api/clinic/subscription/quote  { planId }
 * The pro-rated quote for changing the secretary's own clinic to
 * `planId`, priced exactly as confirming the change would price it
 * right now — credit for the unused days of the current plan, net
 * amount due, and any excess credit. Pure read (beyond the lazy
 * subscription evaluation every read performs): confirming is the
 * POST on /api/clinic/subscription.
 */
const bodySchema = z
  .object({
    planId: z.string().min(1),
    clinicId: z.string().optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requireRoleUser("secretary");
  if ("response" in auth) return auth.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    if (parsed.data.clinicId !== undefined && parsed.data.clinicId !== auth.user.clinicId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const quote = quotePlanChange(auth.user, parsed.data.planId);
    return NextResponse.json({
      quote: {
        plan: { id: quote.plan.id, name: quote.plan.name, priceToman: quote.plan.priceToman, doctorCap: quote.plan.doctorCap },
        action: quote.action,
        unusedCredit: quote.unusedCredit,
        charge: quote.charge,
        excessCredit: quote.excessCredit,
        remainingDays: quote.remainingDays,
        totalDays: quote.totalDays,
      },
    });
  } catch (error) {
    const billing = billingErrorResponse(error);
    if (billing) return billing;
    const staff = staffErrorResponse(error);
    if (staff) return staff;
    throw error;
  }
}
