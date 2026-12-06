import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/billing-api";
import { getAdminBilling } from "@/server/payments-service";

/**
 * GET /api/admin/billing
 * Platform billing overview (admin only, read-only): every clinic's
 * subscription (plan, lazily-evaluated status, period end, doctor
 * usage vs cap) and money totals, plus the most recent payments
 * across all tenants from the append-only ledger.
 */
export async function GET() {
  const auth = await requireAdmin();
  if ("response" in auth) return auth.response;
  const billing = getAdminBilling();
  return NextResponse.json(billing);
}
