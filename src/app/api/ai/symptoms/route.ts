import { NextResponse } from "next/server";
import { COMMON_SYMPTOM_IDS } from "@/lib/ai";
import { presentSymptomCatalog } from "@/server/ai-api";

/**
 * GET /api/ai/symptoms — the public symptom catalog (id, bilingual
 * label, specialty) that the triage chat and the smart-suggestions box
 * render as quick-reply chips, plus the common-symptom ids the chat
 * offers first. Public seed data, same as the specialty list on the
 * landing page.
 */
export async function GET() {
  return NextResponse.json({ symptoms: presentSymptomCatalog(), commonIds: [...COMMON_SYMPTOM_IDS] });
}
