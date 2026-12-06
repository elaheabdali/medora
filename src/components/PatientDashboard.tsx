"use client";

import { CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";

/**
 * Patient dashboard highlights (Phase 4): the next upcoming appointment
 * and a count of what is ahead, computed from the same /api/appointments
 * data the booking surface uses — no separate dashboard endpoint.
 */

interface AppointmentView {
  id: string;
  date: string;
  time: string;
  visitType: "in-person" | "online";
  status: "booked" | "cancelled" | "completed";
  doctorName: { fa: string; en: string };
  specialty: { fa: string; en: string };
  clinicName: { fa: string; en: string };
}

function slotDate(a: AppointmentView): Date | undefined {
  const day = parseDateKey(a.date);
  if (!day) return undefined;
  const [h, m] = a.time.split(":").map(Number);
  day.setHours(h, m, 0, 0);
  return day;
}

export function PatientDashboard() {
  const t = useTranslations("Patient");
  const tb = useTranslations("Booking");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [upcoming, setUpcoming] = useState<AppointmentView[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/appointments")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { appointments: AppointmentView[] }) => {
        if (cancelled) return;
        const now = new Date();
        const future = data.appointments
          .filter((a) => a.status === "booked")
          .filter((a) => {
            const when = slotDate(a);
            return when ? when > now : false;
          })
          .sort((a, b) => (slotDate(a)?.getTime() ?? 0) - (slotDate(b)?.getTime() ?? 0));
        setUpcoming(future);
      })
      .catch(() => {
        if (!cancelled) setUpcoming([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const next = upcoming?.[0];
  const nextDay = next ? parseDateKey(next.date) : undefined;

  return (
    <Card className="mt-5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <CalendarClock className="h-5 w-5 text-primary" />
        {t("dashboardTitle")}
      </h2>
      {upcoming === null ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : next ? (
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border bg-background p-4">
          <div>
            <p className="text-xs font-bold text-muted">{t("nextAppointment")}</p>
            <p className="mt-1 font-extrabold">{next.doctorName[loc]}</p>
            <p className="mt-0.5 text-sm text-muted">
              {next.specialty[loc]} · {next.clinicName[loc]}
            </p>
            <p className="mt-1.5 text-sm font-semibold">
              {nextDay ? `${formatWeekday(nextDay, loc)} — ${formatDate(nextDay, loc)}` : next.date} · {formatTime(next.time, loc)}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge tone="accent">
              {upcoming.length} {t("upcomingCount")}
            </Badge>
            <Badge tone="muted">{next.visitType === "online" ? tb("online") : tb("inPerson")}</Badge>
          </div>
        </div>
      ) : (
        <p className="mt-3 leading-7 text-muted">{t("noUpcoming")}</p>
      )}
    </Card>
  );
}
