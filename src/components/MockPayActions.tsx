"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "./ui/Button";

/**
 * The mock gateway's only interactive part: the payer explicitly
 * chooses the outcome, the choice is recorded on the mock provider
 * via /api/payments/mock-decision, and the browser then follows the
 * returned callback URL — the exact redirect a real gateway would
 * perform, so the callback path is shared by both providers.
 */
export function MockPayActions({ authority }: { authority: string }) {
  const t = useTranslations("Billing");
  const [busy, setBusy] = useState<"success" | "fail" | null>(null);
  const [error, setError] = useState(false);

  async function decide(outcome: "success" | "fail") {
    setBusy(outcome);
    setError(false);
    try {
      const res = await fetch("/api/payments/mock-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authority, outcome }),
      });
      if (!res.ok) throw new Error("decision failed");
      const data = (await res.json()) as { callbackUrl: string };
      window.location.assign(data.callbackUrl);
    } catch {
      setError(true);
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy !== null} onClick={() => void decide("success")}>
          <CheckCircle2 className="h-4 w-4" />
          {t("mockPaySuccess")}
        </Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => void decide("fail")}>
          <XCircle className="h-4 w-4" />
          {t("mockPayFail")}
        </Button>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{t("mockError")}</p>}
    </div>
  );
}
