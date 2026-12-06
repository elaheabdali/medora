import { NextResponse } from "next/server";
import { BillingError, type BillingErrorCode } from "@/lib/payments";
import { findUserById, type User } from "@/lib/users";
import { getSession } from "./auth";
import { PaymentError } from "./payments";

/**
 * Shared helpers for the Phase 6 billing API routes: the
 * BillingError / PaymentError → HTTP status mapping and the admin
 * session check.
 *
 * Like the earlier mappers, recognition is structural as well as
 * instanceof-based: the billing stores are globalThis-pinned and may
 * belong to another Next.js module layer with distinct class copies
 * (see lib/seed.ts). Provider PaymentErrors keep their own codes and
 * surface as 502 — a gateway problem is never the client's 4xx.
 */

const BILLING_ERROR_STATUS: Record<BillingErrorCode, number> = {
  invalid_input: 400,
  not_found: 404,
  plan_not_found: 404,
  no_subscription: 404,
  unknown_authority: 404,
  not_owner: 403,
  forbidden: 403,
  not_payable: 409,
  already_paid: 409,
  amount_mismatch: 409,
  same_plan: 409,
  subscription_inactive: 409,
  plan_doctor_cap: 409,
  merchant_not_configured: 502,
  gateway_unreachable: 502,
  gateway_request_failed: 502,
  gateway_verify_failed: 502,
  gateway_http_error: 502,
  gateway_request_rejected: 502,
  payment_not_completed: 502,
};

export function billingErrorCode(error: unknown): BillingErrorCode | undefined {
  if (error instanceof BillingError) return error.code;
  if (error instanceof PaymentError && error.code in BILLING_ERROR_STATUS) {
    return error.code as BillingErrorCode;
  }
  if (error instanceof Error && (error.name === "BillingError" || error.name === "PaymentError")) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in BILLING_ERROR_STATUS) return code as BillingErrorCode;
  }
  return undefined;
}

export function billingErrorResponse(error: unknown): NextResponse | undefined {
  const code = billingErrorCode(error);
  if (code) {
    return NextResponse.json({ error: code }, { status: BILLING_ERROR_STATUS[code] });
  }
  return undefined;
}

/** The signed-in platform admin, or a ready error response (401 / 403). */
export async function requireAdmin(): Promise<{ user: User } | { response: NextResponse }> {
  const session = await getSession();
  if (!session) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const user = findUserById(session.userId);
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (user.role !== "admin") {
    return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { user };
}
