"use client";

import { Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { VisitSummaryContent } from "@/lib/ai";
import { Badge } from "./ui/Card";

/**
 * AI visit summary (Phase 9) — shared by the doctor panel (preview +
 * saved summary after completion) and the patient medical record.
 * The Demo AI badge is always shown: the summary comes from the demo
 * engine, and the patient should know it was machine-generated from
 * the doctor's notes.
 */
export function AiVisitSummary({ content }: { content: VisitSummaryContent }) {
  const t = useTranslations("Ai");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  return (
    <div className="mt-4 rounded-2xl border border-primary/30 bg-primary-muted/40 p-3.5">
      <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
        <Sparkles className="h-4 w-4 text-primary" />
        {t("summaryTitle")}
        <Badge tone="primary">{t("demoBadge")}</Badge>
      </p>
      <div className="mt-3 space-y-2.5 text-sm leading-6">
        <p>
          <span className="font-bold">{t("summaryComplaint")}: </span>
          {content.chiefComplaint[loc]}
        </p>
        <p>
          <span className="font-bold">{t("summaryFindings")}: </span>
          {content.findings[loc]}
        </p>
        {content.prescriptionNote && (
          <p>
            <span className="font-bold">{t("summaryPrescription")}: </span>
            {content.prescriptionNote[loc]}
          </p>
        )}
        <p>
          <span className="font-bold">{t("summaryRecommendations")}: </span>
          {content.recommendations[loc]}
        </p>
      </div>
    </div>
  );
}
