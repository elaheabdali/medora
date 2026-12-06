"use client";

import { Landmark } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDate, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";

/**
 * Platform billing view (Phase 6, admin panel — read-only).
 *
 * Renders /api/admin/billing: every clinic's subscription (plan,
 * lazily-evaluated status, period end, doctor usage vs cap) with its
 * collected/refunded totals, and the most recent payments across all
 * tenants from the append-only ledger. The admin can look everywhere
 * and change nothing here — there is no write path in this phase.
 */

interface ClinicBilling {
  clinicId: string;
  clinicName: { fa: string; en: string };
  planId: string | null;
  planName: { fa: string; en: string } | null;
  status: "active" | "past_due" | "expired" | "cancelled" | null;
  periodEnd: string | null;
  doctorsUsed: number;
  doctorCap: number | null;
  collected: number;
  refunded: number;
}

interface PaymentRow {
  id: string;
  kind: "visit_fee" | "subscription" | "refund";
  clinicId: string;
  clinicName: { fa: string; en: string };
  refId: string;
  amount: number;
  status: "succeeded" | "refunded";
  gatewayRef?: string;
  memo?: string;
  createdAt: number;
}

interface BillingData {
  clinics: ClinicBilling[];
  payments: PaymentRow[];
}

export function AdminBilling() {
  const t = useTranslations("Billing");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [data, setData] = useState<BillingData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/billing")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("billing"))))
      .then((json: BillingData) => {
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const money = (n: number) => `${n.toLocaleString(locale === "fa" ? "fa-IR" : "en-US")} ${t("toman")}`;

  return (
    <Card className="p-6">
      <h2 className="flex items-center gap-2 text-base font-extrabold">
        <Landmark className="h-5 w-5 text-primary" />
        {t("billingTitle")}
      </h2>
      <p className="mt-2 text-sm leading-6 text-muted">{t("billingSubtitle")}</p>

      {failed ? (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400">{t("errors.generic")}</p>
      ) : data === null ? (
        <p className="mt-3 text-sm text-muted">{t("loading")}</p>
      ) : (
        <>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border text-start text-xs text-muted">
                  <th className="py-2 pe-3 text-start font-bold">{t("colClinic")}</th>
                  <th className="py-2 pe-3 text-start font-bold">{t("colPlan")}</th>
                  <th className="py-2 pe-3 text-start font-bold">{t("colStatus")}</th>
                  <th className="py-2 pe-3 text-start font-bold">{t("colDoctors")}</th>
                  <th className="py-2 pe-3 text-start font-bold">{t("colPeriodEnd")}</th>
                  <th className="py-2 text-start font-bold">{t("colCollected")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.clinics.map((c) => {
                  const end = c.periodEnd ? parseDateKey(c.periodEnd.slice(0, 10)) : undefined;
                  return (
                    <tr key={c.clinicId}>
                      <td className="py-2.5 pe-3 font-semibold">{c.clinicName[loc]}</td>
                      <td className="py-2.5 pe-3">{c.planName ? c.planName[loc] : "—"}</td>
                      <td className="py-2.5 pe-3">
                        {c.status ? (
                          <Badge tone={c.status === "active" ? "primary" : c.status === "past_due" ? "accent" : "muted"}>
                            {t(`subStatus.${c.status}`)}
                          </Badge>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2.5 pe-3">
                        {c.doctorsUsed} / {c.doctorCap === null ? t("unlimited") : c.doctorCap}
                      </td>
                      <td className="py-2.5 pe-3">{end ? formatDate(end, loc) : "—"}</td>
                      <td className="py-2.5">
                        <span className="font-bold">{money(c.collected)}</span>
                        {c.refunded > 0 && <span className="block text-xs text-muted">{t("refunded")}: {money(c.refunded)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <h3 className="mt-6 text-sm font-extrabold">{t("recentPayments")}</h3>
          {data.payments.length === 0 ? (
            <p className="mt-2 text-sm text-muted">{t("emptyPayments")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border text-sm">
              {data.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <span className="font-semibold">{t(`kind.${p.kind}`)}</span>{" "}
                    <span className="text-muted">
                      · {p.clinicName[loc]}
                      {p.gatewayRef ? ` · ${p.gatewayRef}` : ""}
                      {p.memo === "plan_change_credit" ? ` · ${t("creditMemo")}` : ""}
                      {p.memo === "auto_renew" ? ` · ${t("autoRenewMemo")}` : ""}
                    </span>
                  </div>
                  <span className={p.status === "refunded" ? "font-bold text-muted" : "font-bold"}>
                    {p.status === "refunded" ? "−" : ""}
                    {money(p.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
