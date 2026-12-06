import { NextResponse } from "next/server";
import { billingErrorCode } from "@/server/billing-api";
import { handleGatewayCallback } from "@/server/payments-service";

/**
 * GET /api/payments/callback?Authority=…&Status=OK|NOK[&Amount=…]
 *
 * The one callback every gateway returns to. Verification happens
 * server-side in the payment service and is idempotent — replaying
 * this URL (payer refresh, gateway retry) returns the stored outcome
 * and settles nothing twice. The payer is then redirected to where
 * they came from: the patient panel for visit fees, the clinic panel
 * for subscriptions, with a success/failed flag for the UI.
 *
 * A callback whose Amount parameter disagrees with the intent's
 * server-derived amount is the one non-redirect outcome: it is
 * rejected with 409 `amount_mismatch` and settles nothing.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const authority = url.searchParams.get("Authority") ?? "";
  const status = url.searchParams.get("Status") ?? "NOK";
  const amountRaw = url.searchParams.get("Amount");
  const amountParam = amountRaw !== null && /^\d+$/.test(amountRaw) ? Number(amountRaw) : null;

  // An empty or over-long authority can never resolve to an intent;
  // it takes the same failed-payment path an unknown authority takes.
  if (authority.length === 0 || authority.length > 128) {
    return NextResponse.redirect(`${origin}/fa/panel/patient?payment=failed`);
  }

  try {
    const outcome = await handleGatewayCallback(authority, status, amountParam);
    const { intent } = outcome;
    const flag = outcome.kind === "verified" ? "success" : "failed";
    const target =
      intent.purpose === "subscription"
        ? `/${intent.locale}/panel/clinic?payment=${flag}`
        : `/${intent.locale}/panel/patient?payment=${flag}`;
    return NextResponse.redirect(`${origin}${target}`);
  } catch (error) {
    const code = billingErrorCode(error);
    if (code === "amount_mismatch") {
      return NextResponse.json({ error: code }, { status: 409 });
    }
    if (code === "unknown_authority") {
      return NextResponse.redirect(`${origin}/fa/panel/patient?payment=failed`);
    }
    throw error;
  }
}
