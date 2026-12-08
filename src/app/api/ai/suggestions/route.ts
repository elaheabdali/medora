import { NextResponse } from "next/server";
import { parseSuggestionsQuery, presentScoredDoctor, rankSuggestedDoctors, resolveSuggestionsQuery } from "@/server/ai-api";

/**
 * GET /api/ai/suggestions — smart doctor matching, public like the
 * /doctors page itself. Query: symptom (catalog id) | specialty,
 * city, insurance, visitType. Returns the ranked doctors with their
 * score, the reasons behind the rank, and the earliest free slot, so
 * the UI can explain every recommendation instead of asserting it.
 * An unknown symptom id is a 400 — clients only send catalog ids.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const parsed = parseSuggestionsQuery({
    symptom: url.searchParams.get("symptom") ?? undefined,
    specialty: url.searchParams.get("specialty") ?? undefined,
    city: url.searchParams.get("city") ?? undefined,
    insurance: url.searchParams.get("insurance") ?? undefined,
    visitType: (url.searchParams.get("visitType") as "in-person" | "online" | null) ?? undefined,
  });
  if (!parsed) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const resolved = resolveSuggestionsQuery(parsed);
  if ("error" in resolved) {
    return NextResponse.json({ error: "unknown_symptom" }, { status: 400 });
  }
  const suggestions = rankSuggestedDoctors(parsed, new Date()).map(presentScoredDoctor);
  return NextResponse.json({ suggestions });
}
