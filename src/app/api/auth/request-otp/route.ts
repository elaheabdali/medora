import { NextResponse } from "next/server";
import { z } from "zod";
import { requestOtp } from "@/server/auth";

const bodySchema = z.object({ phone: z.string().regex(/^09\d{9}$/) });

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  }
  const result = requestOtp(parsed.data.phone);
  if (!result.ok) {
    const status = result.error === "rate_limited" ? 429 : 404;
    return NextResponse.json({ error: result.error }, { status });
  }
  // demoCode is present only in demo mode (see isDemoOtp) — never in production.
  return NextResponse.json({ ok: true, demoCode: result.demoCode });
}
