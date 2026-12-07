import { NextResponse } from "next/server";
import { z } from "zod";
import { requestOtp } from "@/server/auth";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  RATE_LIMITS,
} from "@/server/rate-limit";

const bodySchema = z.object({ phone: z.string().regex(/^09\d{9}$/) }).strict();

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  }
  // Phase 8: per-IP limiter on top of the per-phone limit in server/auth.ts.
  const limit = checkRateLimit("otp-request", clientIp(req), RATE_LIMITS.otpRequest);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const result = requestOtp(parsed.data.phone);
  if (!result.ok) {
    const status = result.error === "rate_limited" ? 429 : 404;
    return NextResponse.json({ error: result.error }, { status });
  }
  // demoCode is present only in demo mode (see isDemoOtp) — never in production.
  return NextResponse.json({ ok: true, demoCode: result.demoCode });
}
