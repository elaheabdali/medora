"use client";

import { Search, Sparkles, Star } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDate, formatFee, formatTime, parseDateKey } from "@/lib/dates";
import { CITIES, INSURANCES, SPECIALTIES } from "@/lib/seed";
import type { Doctor, LocalizedText } from "@/lib/types";
import { Badge, Card } from "./ui/Card";
import { Button, ButtonLink } from "./ui/Button";
import { FieldLabel, Select } from "./ui/Field";

/**
 * Smart doctor suggestions (Phase 9) on the public /doctors page.
 * Pick a symptom (optionally a city, insurance and visit type) and
 * the AI matcher ranks the doctors with an explainable score — every
 * reason behind the rank is shown next to it. Public, like discovery
 * itself; no sign-in needed.
 */

interface SymptomOption {
  id: string;
  label: LocalizedText;
  specialtyId: string;
}

type MatchReason =
  | "specialty_match"
  | "symptom_match"
  | "insurance_accepted"
  | "same_city"
  | "top_rated"
  | "earliest_slot"
  | "online_available";

interface Suggestion {
  doctor: Doctor;
  score: number;
  reasons: MatchReason[];
  earliestSlot: { dateKey: string; time: string } | null;
  /** Live review numbers (real rows only — see lib/reviews.ts). */
  rating: number | null;
  reviewsCount: number;
}

const REASON_KEYS: Record<MatchReason, string> = {
  specialty_match: "reasonSpecialtyMatch",
  symptom_match: "reasonSymptomMatch",
  insurance_accepted: "reasonInsuranceAccepted",
  same_city: "reasonSameCity",
  top_rated: "reasonTopRated",
  earliest_slot: "reasonEarliestSlot",
  online_available: "reasonOnlineAvailable",
};

const ERROR_KEYS = ["invalid_input", "unknown_symptom", "generic"] as const;

export function SmartSuggestions() {
  const t = useTranslations("Ai");
  const td = useTranslations("Doctors");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [symptoms, setSymptoms] = useState<SymptomOption[]>([]);
  const [symptom, setSymptom] = useState("");
  const [city, setCity] = useState("");
  const [insurance, setInsurance] = useState("");
  const [visitType, setVisitType] = useState<"all" | "in-person" | "online">("all");
  const [results, setResults] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/symptoms")
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { symptoms: SymptomOption[] };
        if (!cancelled) setSymptoms(data.symptoms);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function find() {
    if (!symptom) return;
    setError(null);
    setBusy(true);
    try {
      const params = new URLSearchParams({ symptom });
      if (city) params.set("city", city);
      if (insurance) params.set("insurance", insurance);
      if (visitType !== "all") params.set("visitType", visitType);
      const res = await fetch(`/api/ai/suggestions?${params.toString()}`);
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const data = (await res.json()) as { suggestions: Suggestion[] };
      setResults(data.suggestions);
    } catch (err) {
      const code = err instanceof Error ? err.message : "generic";
      setError(t(`errors.${(ERROR_KEYS as readonly string[]).includes(code) ? code : "generic"}`));
      setResults([]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-6 p-6">
      <h2 className="flex flex-wrap items-center gap-2 text-lg font-black">
        <Sparkles className="h-5 w-5 text-primary" />
        {t("suggestionsTitle")}
        <Badge tone="primary">{t("demoBadge")}</Badge>
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted">{t("suggestionsSubtitle")}</p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <FieldLabel htmlFor="ai-symptom">{t("suggestionsSymptom")}</FieldLabel>
          <Select id="ai-symptom" value={symptom} onChange={(e) => setSymptom(e.target.value)}>
            <option value="">{t("suggestionsAllSymptoms")}</option>
            {symptoms.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label[loc]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="ai-city">{t("suggestionsCity")}</FieldLabel>
          <Select id="ai-city" value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">{t("suggestionsAllCities")}</option>
            {CITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name[loc]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="ai-insurance">{t("suggestionsInsurance")}</FieldLabel>
          <Select id="ai-insurance" value={insurance} onChange={(e) => setInsurance(e.target.value)}>
            <option value="">{t("suggestionsAllInsurances")}</option>
            {INSURANCES.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name[loc]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="ai-visit">{t("suggestionsVisitType")}</FieldLabel>
          <Select
            id="ai-visit"
            value={visitType}
            onChange={(e) => setVisitType(e.target.value as typeof visitType)}
          >
            <option value="all">{t("suggestionsAllTypes")}</option>
            <option value="in-person">{td("inPerson")}</option>
            <option value="online">{td("online")}</option>
          </Select>
        </div>
      </div>
      <div className="mt-4">
        <Button onClick={() => void find()} disabled={busy || !symptom}>
          <Search className="h-4 w-4" />
          {busy ? t("suggestionsFinding") : t("suggestionsFind")}
        </Button>
      </div>

      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      {results !== null && (
        <div className="mt-5">
          {results.length === 0 ? (
            <p className="text-sm leading-6 text-muted">{t("suggestionsEmpty")}</p>
          ) : (
            <ul className="space-y-3">
              {results.map((suggestion, i) => {
                const doctor = suggestion.doctor;
                const specialty = SPECIALTIES.find((s) => s.id === doctor.specialtyId);
                const day = suggestion.earliestSlot ? parseDateKey(suggestion.earliestSlot.dateKey) : null;
                return (
                  <li
                    key={doctor.id}
                    className="rounded-2xl border border-border bg-background p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-extrabold">
                          {i + 1}. {doctor.name[loc]}
                        </p>
                        <p className="mt-0.5 text-sm text-muted">
                          {specialty?.name[loc]} · {doctor.city[loc]} · {formatFee(doctor.feeToman, loc)}{" "}
                          {td("toman")}
                        </p>
                        <p className="mt-1 flex items-center gap-1 text-sm font-semibold">
                          <Star className="h-4 w-4 fill-accent text-accent" />
                          {suggestion.rating === null
                            ? td("noReviews")
                            : `${suggestion.rating.toFixed(1)} · ${suggestion.reviewsCount} ${td("reviews")}`}
                          {day && suggestion.earliestSlot
                            ? ` · ${t("suggestionsEarliest")}: ${formatDate(day, loc)} ${formatTime(suggestion.earliestSlot.time, loc)}`
                            : ""}
                        </p>
                      </div>
                      <Badge tone="primary">
                        {t("suggestionsScore")}: {suggestion.score}
                      </Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {suggestion.reasons.map((reason) => (
                        <Badge key={reason} tone="muted">
                          {t(REASON_KEYS[reason])}
                        </Badge>
                      ))}
                    </div>
                    <div className="mt-3">
                      <ButtonLink size="sm" href={`/doctors/${doctor.id}`}>
                        {td("viewProfile")}
                      </ButtonLink>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
