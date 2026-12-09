"use client";

import { BarChart3 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toJalaali } from "jalaali-js";
import { formatNumber, parseDateKey, toFaDigits } from "@/lib/dates";
import type { ClinicAnalytics } from "@/lib/analytics";
import { Badge, Card } from "./ui/Card";
import { Reveal } from "./Reveal";

/**
 * Clinic analytics (Phase 10): the secretary's view of their own
 * clinic's real numbers — revenue from the payment ledger, fill rate
 * from the working-hour schedules, popular doctors and a 7-day trend.
 * Charts are plain SVG bars (no new dependency); every number comes
 * from GET /api/clinic/analytics, never from the client.
 */

const DAY_OPTIONS = [7, 30, 90] as const;

/** Short day label for a trend bar: Jalali day number in FA, Gregorian in EN. */
function trendDayLabel(date: Date, locale: string): string {
  if (locale === "fa") {
    const { jd } = toJalaali(date.getFullYear(), date.getMonth() + 1, date.getDate());
    return toFaDigits(jd);
  }
  return String(date.getDate());
}

export function ClinicAnalytics() {
  const t = useTranslations("Analytics");
  const locale = useLocale();
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<ClinicAnalytics | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    // Initial load inside the effect (promise chain + cancelled flag,
    // the same pattern MyAppointments uses) so the fetch is tied to
    // the days window without a setState-in-effect lint error.
    let cancelled = false;
    fetch(`/api/clinic/analytics?days=${days}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((body: { analytics: ClinicAnalytics }) => {
        if (!cancelled) {
          setData(body.analytics);
          setError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  const maxTrend = Math.max(1, ...(data?.weeklyTrend.map((d) => d.appointments) ?? [0]));
  const maxDoctor = Math.max(1, ...(data?.topDoctors.map((d) => d.completed + d.booked) ?? [0]));

  return (
    <Reveal>
      <Card className="mt-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black">
              <BarChart3 className="h-5 w-5 text-primary" />
              {t("title")}
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-muted">{t("subtitle")}</p>
          </div>
          <div className="flex gap-1.5" role="group" aria-label={t("title")}>
            {DAY_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setDays(option)}
                aria-pressed={days === option}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  days === option ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary"
                }`}
              >
                {t(`days${option}`)}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <p className="mt-4 text-sm text-danger">{t("noData")}</p>
        ) : !data ? (
          <p className="mt-4 text-sm text-muted">…</p>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl bg-surface-muted p-4">
                <p className="text-xl font-black text-primary" dir="ltr">
                  {formatNumber(data.revenueToman, locale as "fa" | "en")}
                </p>
                <p className="mt-1 text-xs font-bold text-muted">{t("revenue")}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {t("revenueNote")} · {t("refunded")}: {formatNumber(data.refundedToman, locale as "fa" | "en")}
                </p>
              </div>
              <div className="rounded-2xl bg-surface-muted p-4">
                <p className="text-xl font-black text-primary">{formatNumber(data.paidVisits, locale as "fa" | "en")}</p>
                <p className="mt-1 text-xs font-bold text-muted">{t("paidVisits")}</p>
              </div>
              <div className="rounded-2xl bg-surface-muted p-4">
                <p className="text-xl font-black text-primary">{formatNumber(data.appointmentsTotal, locale as "fa" | "en")}</p>
                <p className="mt-1 text-xs font-bold text-muted">{t("appointments")}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {t("completed")}: {formatNumber(data.completedVisits, locale as "fa" | "en")}
                </p>
              </div>
              <div className="rounded-2xl bg-surface-muted p-4">
                <p className="text-xl font-black text-primary">
                  {data.fillRate === null ? "—" : `${Math.round(data.fillRate * 100)}%`}
                </p>
                <p className="mt-1 text-xs font-bold text-muted">{t("fillRate")}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {data.fillRate === null
                    ? t("noSlots")
                    : t("fillRateNote", { taken: data.takenSlots, offered: data.offeredSlots })}
                </p>
              </div>
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <div>
                <h3 className="font-extrabold">{t("weeklyTrend")}</h3>
                <div className="mt-3 flex h-36 items-end gap-2" role="img" aria-label={t("weeklyTrend")}>
                  {data.weeklyTrend.map((day) => {
                    const date = parseDateKey(day.dateKey);
                    return (
                      <div key={day.dateKey} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <span className="text-[11px] font-bold text-muted">{day.appointments}</span>
                        <span
                          className="w-full max-w-10 rounded-t-lg bg-primary transition-all"
                          style={{ height: `${Math.max(day.appointments === 0 ? 2 : 8, (day.appointments / maxTrend) * 100)}%` }}
                          title={`${day.dateKey}: ${day.appointments} ${t("visits")}`}
                        />
                        <span className="text-[10px] font-semibold text-muted">
                          {date ? trendDayLabel(date, locale) : day.dateKey}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="font-extrabold">{t("topDoctors")}</h3>
                {data.topDoctors.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">{t("noData")}</p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {data.topDoctors.map((doctor) => {
                      const visits = doctor.completed + doctor.booked;
                      return (
                        <li key={doctor.doctorId}>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="font-bold">{doctor.name[locale as "fa" | "en"]}</span>
                            <span className="flex items-center gap-2">
                              <Badge tone="muted">
                                {visits} {t("visits")}
                              </Badge>
                              <span className="font-semibold text-muted" dir="ltr">
                                {formatNumber(doctor.revenueToman, locale as "fa" | "en")}
                              </span>
                            </span>
                          </div>
                          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-muted">
                            <span
                              className="block h-full rounded-full bg-accent transition-all"
                              style={{ width: `${(visits / maxDoctor) * 100}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </Card>
    </Reveal>
  );
}
