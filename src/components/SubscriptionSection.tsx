"use client";

import { CalendarClock, CreditCard, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { formatDate, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";

/**
 * Clinic subscription section (Phase 6) inside the clinic panel.
 *
 * Shows the clinic's own subscription — plan, lazily-evaluated
 * status, period end, doctor usage vs the plan cap — and the plan
 * catalogue with the pro-rated quote for each target plan (unused
 * credit, net charge, excess credit) BEFORE confirming. Confirming
 * either applies a zero-charge change immediately or redirects to
 * the gateway; the callback settles exactly the captured quote.
 * Everything is scoped to the secretary's clinic by the API — this
 * component never sends a clinic id.
 */

interface SubscriptionView {
  planId: string;
  planName: { fa: string; en: string };
  priceToman: number;
  doctorCap: number | null;
  status: "active" | "past_due" | "expired" | "cancelled";
  periodEnd: string;
  autoRenew: boolean;
  daysRemaining: number;
}

interface QuoteView {
  plan: { id: string; name: { fa: string; en: string }; priceToman: number; doctorCap: number | null };
  action: "current" | "change" | "purchase";
  unusedCredit: number;
  charge: number;
  excessCredit: number;
  remainingDays: number;
  totalDays: number;
}

interface Overview {
  subscription: SubscriptionView | null;
  quotes: QuoteView[];
  doctorsUsed: number;
}

const ERROR_KEYS = [
  "same_plan",
  "plan_not_found",
  "no_subscription",
  "subscription_inactive",
  "plan_doctor_cap",
  "merchant_not_configured",
  "gateway_unreachable",
  "gateway_request_failed",
  "invalid_input",
  "forbidden",
  "unauthorized",
] as const;

export function SubscriptionSection() {
  const t = useTranslations("Billing");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const searchParams = useSearchParams();
  const paymentFlag = searchParams.get("payment");

  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);

  const money = useCallback(
    (n: number) => `${n.toLocaleString(locale === "fa" ? "fa-IR" : "en-US")} ${t("toman")}`,
    [locale, t],
  );

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/clinic/subscription");
      if (!res.ok) throw new Error("generic");
      setOverview((await res.json()) as Overview);
    } catch {
      setOverview((prev) => prev ?? { subscription: null, quotes: [], doctorsUsed: 0 });
      setError(t("errors.generic"));
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/clinic/subscription")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("generic"))))
      .then((data: Overview) => {
        if (!cancelled) setOverview(data);
      })
      .catch(() => {
        if (!cancelled) {
          setOverview({ subscription: null, quotes: [], doctorsUsed: 0 });
          setError(t("errors.generic"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  // Gateway return flag (?payment=success|failed) is derived during
  // render, never copied into state inside an effect: the callback has
  // already settled server-side; this only drives the banner.
  const shownNotice = notice ?? (paymentFlag === "success" ? t("subPaymentSuccess") : null);
  const shownError = error ?? (paymentFlag === "failed" ? t("subPaymentFailed") : null);

  const sub = overview?.subscription;

  async function changePlan(quote: QuoteView) {
    setError(null);
    setNotice(null);
    setBusyPlan(quote.plan.id);
    try {
      const res = await fetch("/api/clinic/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: quote.plan.id, locale }),
      });
      const data = (await res.json().catch(() => null)) as
        | { payUrl?: string; applied?: boolean; error?: string }
        | null;
      if (!res.ok) throw new Error(data?.error ?? "generic");
      if (data?.payUrl) {
        window.location.assign(data.payUrl);
        return;
      }
      if (data?.applied) {
        setNotice(t("subChanged"));
        await load();
      }
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setBusyPlan(null);
    }
  }

  async function toggleAutoRenew(next: boolean) {
    setError(null);
    try {
      const res = await fetch("/api/clinic/subscription", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoRenew: next }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    }
  }

  const periodEndDate = sub ? parseDateKey(sub.periodEnd.slice(0, 10)) : undefined;

  return (
    <Card className="mt-5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <CreditCard className="h-5 w-5 text-primary" />
        {t("subTitle")}
      </h2>

      {shownNotice && <p className="mt-3 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{shownNotice}</p>}
      {shownError && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{shownError}</p>}

      {overview === null ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : (
        <>
          <div className="mt-4 rounded-2xl border border-border bg-background p-4">
            {sub ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-extrabold">
                    {t("currentPlan")}: {sub.planName[loc]}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                    <CalendarClock className="h-4 w-4" />
                    {t("periodEnds")}: {periodEndDate ? formatDate(periodEndDate, loc) : sub.periodEnd.slice(0, 10)} ·{" "}
                    {sub.daysRemaining} {t("daysLeft")}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {t("doctorsUsed")}: {overview.doctorsUsed} / {sub.doctorCap === null ? t("unlimited") : sub.doctorCap}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <Badge tone={sub.status === "active" ? "primary" : sub.status === "past_due" ? "accent" : "muted"}>
                    {t(`subStatus.${sub.status}`)}
                  </Badge>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={sub.autoRenew}
                      onChange={(e) => void toggleAutoRenew(e.target.checked)}
                    />
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("autoRenew")}
                  </label>
                </div>
              </div>
            ) : (
              <p className="leading-7 text-muted">{t("noSubscription")}</p>
            )}
          </div>

          <ul className="mt-4 grid gap-3 sm:grid-cols-3">
            {overview.quotes.map((quote) => {
              const isCurrent = quote.action === "current";
              return (
                <li key={quote.plan.id} className="flex flex-col rounded-2xl border border-border bg-background p-4">
                  <p className="font-extrabold">{quote.plan.name[loc]}</p>
                  <p className="mt-1 text-sm font-black text-primary">{money(quote.plan.priceToman)} / {t("perMonth")}</p>
                  <p className="mt-1 text-xs text-muted">
                    {t("doctorCap")}: {quote.plan.doctorCap === null ? t("unlimited") : quote.plan.doctorCap}
                  </p>
                  {!isCurrent && (
                    <dl className="mt-3 space-y-1 text-xs">
                      {quote.action === "change" && (
                        <>
                          <div className="flex justify-between">
                            <dt className="text-muted">{t("quoteCredit")}</dt>
                            <dd className="font-semibold">{money(quote.unusedCredit)}</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt className="text-muted">{t("quoteDays")}</dt>
                            <dd className="font-semibold">
                              {quote.remainingDays}/{quote.totalDays}
                            </dd>
                          </div>
                          {quote.excessCredit > 0 && (
                            <div className="flex justify-between">
                              <dt className="text-muted">{t("quoteExcess")}</dt>
                              <dd className="font-semibold">{money(quote.excessCredit)}</dd>
                            </div>
                          )}
                        </>
                      )}
                      <div className="flex justify-between border-t border-border pt-1.5 text-sm">
                        <dt className="font-bold">{t("quoteCharge")}</dt>
                        <dd className="font-black">{money(quote.charge)}</dd>
                      </div>
                    </dl>
                  )}
                  <div className="mt-auto pt-4">
                    {isCurrent ? (
                      <Badge tone="primary">{t("currentPlanBadge")}</Badge>
                    ) : (
                      <Button size="sm" disabled={busyPlan === quote.plan.id} onClick={() => void changePlan(quote)}>
                        {quote.action === "purchase"
                          ? sub && sub.status !== "active"
                            ? t("renewNow")
                            : t("subscribeNow")
                          : t("changePlan")}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}
