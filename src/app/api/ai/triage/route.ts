import { NextResponse } from "next/server";
import { getAiProvider } from "@/lib/ai";
import { requirePatient } from "@/server/booking-api";
import { aiErrorResponse, parseTriageBody } from "@/server/ai-api";
import { checkRateLimit, clientIp, RATE_LIMITS, rateLimitedResponse } from "@/server/rate-limit";

/**
 * POST /api/ai/triage — one turn of the patient triage chat.
 * Patient-only; the client sends the whole transcript (stateless
 * server) and gets the next assistant reply, quick-reply chips and,
 * at the end, the recommended specialty + ranked doctors. Rate
 * limited like the other sensitive endpoints (20/min per IP+user).
 * The demo engine is labelled in the response so the UI can show the
 * "Demo AI" badge honestly.
 */
export async function POST(req: Request) {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  const limit = checkRateLimit("ai-triage", `${clientIp(req)}:${auth.user.id}`, RATE_LIMITS.aiTriage);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  const parsed = parseTriageBody(await req.json().catch(() => null));
  if (!parsed) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const provider = getAiProvider();
    const reply = provider.triage({ messages: parsed.messages, locale: parsed.locale });
    return NextResponse.json({ ...reply, provider: provider.name });
  } catch (error) {
    const response = aiErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
