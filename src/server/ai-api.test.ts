import { describe, expect, it } from "vitest";
import {
  parseSuggestionsQuery,
  parseTriageBody,
  presentSymptomCatalog,
  rankSuggestedDoctors,
  resolveSuggestionsQuery,
} from "./ai-api";

/**
 * Phase 9 tests — the AI API validation layer. The Zod schemas live
 * in server/ai-api.ts so these parses are exactly what the routes
 * run; a bad body or query is rejected here, never in a handler.
 */

describe("parseTriageBody", () => {
  it("accepts a transcript of user and assistant messages", () => {
    const parsed = parseTriageBody({
      messages: [
        { role: "user", text: "دندان‌درد دارم" },
        { role: "assistant", text: "شدت آن چقدر است؟" },
      ],
      locale: "fa",
    });
    expect(parsed?.messages).toHaveLength(2);
    expect(parsed?.locale).toBe("fa");
  });

  it("rejects an empty transcript, an over-long message, and a bad locale", () => {
    expect(parseTriageBody({ messages: [], locale: "fa" })).toBeUndefined();
    expect(parseTriageBody({ messages: [{ role: "user", text: "x".repeat(501) }], locale: "fa" })).toBeUndefined();
    expect(parseTriageBody({ messages: [{ role: "user", text: "hi" }], locale: "de" })).toBeUndefined();
    expect(parseTriageBody({ messages: [{ role: "system", text: "hi" }], locale: "en" })).toBeUndefined();
    expect(parseTriageBody({ messages: [{ role: "user", text: "hi" }], locale: "fa", extra: 1 })).toBeUndefined();
    expect(parseTriageBody(null)).toBeUndefined();
  });
});

describe("parseSuggestionsQuery + resolveSuggestionsQuery", () => {
  it("resolves a symptom id to its specialty", () => {
    const parsed = parseSuggestionsQuery({ symptom: "toothache" });
    expect(parsed).toBeDefined();
    expect(resolveSuggestionsQuery(parsed!)).toEqual({ symptomId: "toothache", specialtyId: "dentistry" });
  });

  it("accepts a plain specialty/city/insurance query", () => {
    const parsed = parseSuggestionsQuery({ specialty: "cardiology", city: "tehran", insurance: "tamin" });
    expect(parsed?.specialty).toBe("cardiology");
    expect(resolveSuggestionsQuery(parsed!)).toEqual({ specialtyId: "cardiology" });
  });

  it("rejects an unknown symptom and an invalid visit type", () => {
    const parsed = parseSuggestionsQuery({ symptom: "not-a-symptom" });
    expect(parsed).toBeDefined();
    expect(resolveSuggestionsQuery(parsed!)).toEqual({ error: "unknown_symptom" });
    expect(parseSuggestionsQuery({ visitType: "phone" })).toBeUndefined();
  });

  it("ranks doctors for a symptom query", () => {
    const ranked = rankSuggestedDoctors({ symptom: "toothache" }, new Date(2026, 11, 7, 5, 0, 0));
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.every((s) => s.doctor.specialtyId === "dentistry")).toBe(true);
  });
});

describe("presentSymptomCatalog", () => {
  it("lists every symptom with a bilingual label and specialty", () => {
    const catalog = presentSymptomCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(30);
    for (const entry of catalog) {
      expect(entry.label.fa.trim()).not.toBe("");
      expect(entry.label.en.trim()).not.toBe("");
      expect(entry.specialtyId.trim()).not.toBe("");
    }
  });
});
