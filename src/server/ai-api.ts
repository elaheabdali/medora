import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AiError,
  SYMPTOMS,
  getSymptom,
  scoreDoctors,
  type ScoredDoctor,
} from "@/lib/ai";
import { reviewAggregate } from "@/lib/reviews";

/**
 * Shared helpers for the Phase 9 AI API routes.
 *
 * The Zod schemas live here (not inside the route files) so the
 * validation is unit-testable without HTTP: the same parse that
 * rejects a bad body in production is what the tests exercise.
 */

const messageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    text: z.string().min(1).max(500),
  })
  .strict();

export const triageBodySchema = z
  .object({
    messages: z.array(messageSchema).min(1).max(20),
    locale: z.enum(["fa", "en"]),
  })
  .strict();

export type TriageBody = z.infer<typeof triageBodySchema>;

/** Parse a triage request body; undefined when it fails validation. */
export function parseTriageBody(raw: unknown): TriageBody | undefined {
  const parsed = triageBodySchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export const suggestionsQuerySchema = z
  .object({
    symptom: z.string().max(100).optional(),
    specialty: z.string().max(100).optional(),
    city: z.string().max(100).optional(),
    insurance: z.string().max(100).optional(),
    visitType: z.enum(["in-person", "online"]).optional(),
  })
  .strict();

export type SuggestionsQuery = z.infer<typeof suggestionsQuerySchema>;

/** Parse suggestions query params; undefined when they fail validation. */
export function parseSuggestionsQuery(raw: Record<string, string | undefined>): SuggestionsQuery | undefined {
  const parsed = suggestionsQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Resolve the symptom/specialty the suggestions query asks for. An
 * unknown symptom id is a 400 (the client only ever sends ids from
 * the catalog), while an unknown specialty/city/insurance id simply
 * matches nothing — those come from the same public seed lists.
 */
export function resolveSuggestionsQuery(query: SuggestionsQuery): { specialtyId?: string; symptomId?: string } | { error: "unknown_symptom" } {
  if (query.symptom) {
    const symptom = getSymptom(query.symptom);
    if (!symptom) return { error: "unknown_symptom" };
    return { symptomId: symptom.id, specialtyId: symptom.specialtyId };
  }
  return { specialtyId: query.specialty || undefined };
}

/** The public symptom catalog, for chips in the triage chat and the suggestions box. */
export function presentSymptomCatalog(): { id: string; label: { fa: string; en: string }; specialtyId: string }[] {
  return SYMPTOMS.map((s) => ({ id: s.id, label: s.label, specialtyId: s.specialtyId }));
}

/** One ranked doctor for the suggestions response (public seed data, same as /doctors). */
export function presentScoredDoctor(scored: ScoredDoctor): {
  doctor: ScoredDoctor["doctor"];
  score: number;
  reasons: ScoredDoctor["reasons"];
  earliestSlot: ScoredDoctor["earliestSlot"];
  /** Live review numbers (real rows only — see lib/reviews.ts). */
  rating: number | null;
  reviewsCount: number;
} {
  const agg = reviewAggregate(scored.doctor.id);
  return {
    doctor: scored.doctor,
    score: scored.score,
    reasons: scored.reasons,
    earliestSlot: scored.earliestSlot,
    rating: agg.average,
    reviewsCount: agg.count,
  };
}

/** Rank doctors for a validated suggestions query. */
export function rankSuggestedDoctors(query: SuggestionsQuery, now: Date): ScoredDoctor[] {
  const resolved = resolveSuggestionsQuery(query);
  if ("error" in resolved) return [];
  return scoreDoctors({
    specialtyId: resolved.specialtyId,
    symptomId: resolved.symptomId,
    cityId: query.city || undefined,
    insuranceId: query.insurance || undefined,
    visitType: query.visitType,
    now,
  });
}

/** Map an AiError to a response; undefined = not ours. */
export function aiErrorResponse(error: unknown): NextResponse | undefined {
  if (error instanceof AiError) {
    return NextResponse.json({ error: error.code }, { status: 503 });
  }
  if (error instanceof Error && error.name === "AiError") {
    const code = (error as { code?: unknown }).code;
    if (code === "llm_not_configured") {
      return NextResponse.json({ error: "llm_not_configured" }, { status: 503 });
    }
  }
  return undefined;
}
