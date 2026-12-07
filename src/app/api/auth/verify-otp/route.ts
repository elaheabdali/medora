import { NextResponse } from "next/server";
import { z } from "zod";
import { roleHome } from "@/i18n/routing";
import { setSessionCookie, verifyOtp } from "@/server/auth";
import {
  checkRateLimit,
  clientIp,
  rateLimitedResponse,
  RATE_LIMITS,
} from "@/server/rate-limit";

const bodySchema = z
  .object({
    phone: z.string().regex(/^09\d{9}$/),
    code: z.string().regex(/^\d{5}$/),
  })
  .strict();

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  // Phase 8: per-IP brute-force guard on top of the 5-attempt code expiry.
  const limit = checkRateLimit("otp-verify", clientIp(req), RATE_LIMITS.otpVerify);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const user = verifyOtp(parsed.data.phone, parsed.data.code);
  if (!user) {
    return NextResponse.json({ error: "invalid_or_expired_code" }, { status: 401 });
  }
  await setSessionCookie(user);
  return NextResponse.json({ ok: true, role: user.role, redirectTo: roleHome[user.role] });
}
