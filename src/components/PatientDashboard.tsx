"use client";

import { CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { upcomingAppointments } from "@/lib/patient";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";

/**
 * Patient dashboard summary (Phase 4, reshaped in Phase 11): the
 * dashboard tab is an overview only — stat cards, the next upcoming
 * appointment and the latest few notifications with a "view all"
 * link into the notifications tab. Full lists live in their own
 * tabs, so this card stays short and the page stops scrolling.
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

interface NotificationView {
  id: string;
  title: { fa: string; en: string };
  body: { fa: string; en: string };
  read: boolean;
}

export function PatientDashboard({ onViewAllNotifications }: { onViewAllNotifications?: () => void }) {
  const t = useTranslations("Patient");
  const tb = useTranslations("Booking");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [appointments, setAppointments] = useState<AppointmentView[] | null>(null);
  const [notifications, setNotifications] = useState<NotificationView[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/appointments")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { appointments: AppointmentView[] }) => {
        if (!cancelled) setAppointments(data.appointments);
      })
      .catch(() => {
        if (!cancelled) setAppointments([]);
      });
    fetch("/api/patient/notifications")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { notifications: NotificationView[] }) => {
        if (!cancelled) setNotifications(data.notifications);
      })
      .catch(() => {
        if (!cancelled) setNotifications([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Tehran-anchored "upcoming" (see lib/patient.ts): slot times are
  // Tehran wall time, never the browser's local timezone. The demo
  // visit seed is excluded from the count by upcomingAppointments().
  const upcoming = appointments === null ? null : upcomingAppointments(appointments);
  const completedCount = appointments?.filter((a) => a.status === "completed").length ?? 0;
  const unreadCount = notifications?.filter((n) => !n.read).length ?? 0;
  const next = upcoming?.[0];
  const nextDay = next ? parseDateKey(next.date) : undefined;
  const latest = (notifications ?? []).slice(0, 3);

  return (
    <Card className="mt-5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <CalendarClock className="h-5 w-5 text-primary" />
        {t("dashboardTitle")}
      </h2>
      {upcoming === null ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-2xl border border-border bg-background p-3 text-center">
              <p className="text-2xl font-black">{upcoming.length}</p>
              <p className="mt-0.5 text-xs font-bold text-muted">{t("statsUpcoming")}</p>
            </div>
            <div className="rounded-2xl border border-border bg-background p-3 text-center">
              <p className="text-2xl font-black">{completedCount}</p>
              <p className="mt-0.5 text-xs font-bold text-muted">{t("statsCompleted")}</p>
            </div>
            <div className="rounded-2xl border border-border bg-background p-3 text-center">
              <p className="text-2xl font-black">{unreadCount}</p>
              <p className="mt-0.5 text-xs font-bold text-muted">{t("statsUnread")}</p>
            </div>
          </div>
          {next ? (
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
          {latest.length > 0 && (
            <div className="mt-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-extrabold">{t("latestNotifications")}</p>
                {onViewAllNotifications && (
                  <Button size="sm" variant="ghost" onClick={onViewAllNotifications}>
                    {t("viewAll")}
                  </Button>
                )}
              </div>
              <ul className="mt-2 space-y-2">
                {latest.map((n) => (
                  <li
                    key={n.id}
                    className={`rounded-2xl border p-3 ${n.read ? "border-border bg-background" : "border-primary/40 bg-primary-muted/40"}`}
                  >
                    <p className="text-sm font-extrabold">{n.title[loc]}</p>
                    <p className="mt-0.5 text-sm leading-6 text-muted">{n.body[loc]}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
