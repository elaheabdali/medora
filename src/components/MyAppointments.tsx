"use client";

import { CalendarX, CheckCircle2, CreditCard, MoveRight, Star, Video, MapPin } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { isPayableAppointment } from "@/lib/booking";
import { dateKeyOf, formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { isPastAppointment } from "@/lib/patient";
import { filterAppointments, resolveAppointmentFilter, type AppointmentFilter } from "@/lib/patient-tabs";
import { Badge, Card } from "./ui/Card";
import { Button, ButtonLink } from "./ui/Button";
import { EmptyState } from "./EmptyState";
import { ReviewForm } from "./DoctorReviews";

/**
 * My appointments (Phase 3 booking surface inside the patient panel).
 *
 * Lists the signed-in patient's appointments from /api/appointments and
 * supports cancel + reschedule. Both actions are optimistic: the list
 * updates immediately, and an API error rolls the change back, shows the
 * localised reason and refetches the server truth. The reschedule picker
 * reuses the same availability/slots endpoints as the booking calendar.
 */

interface AppointmentView {
  id: string;
  doctorId: string;
  clinicId: string;
  date: string;
  time: string;
  visitType: "in-person" | "online";
  status: "booked" | "checked_in" | "cancelled" | "completed";
  feeToman: number;
  paymentStatus: "unpaid" | "pending" | "paid" | "failed" | "refunded";
  /** The visit-room window the API reports (online visits only). */
  roomWindow?: "before" | "open" | "closed";
  doctorName: { fa: string; en: string };
  specialty: { fa: string; en: string };
  clinicName: { fa: string; en: string };
}

interface DayAvailability {
  dateKey: string;
  total: number;
  free: number;
}

interface DaySlot {
  time: string;
  available: boolean;
}

const ERROR_KEYS = [
  "slot_taken",
  "in_the_past",
  "not_working_day",
  "invalid_slot",
  "invalid_visit_type",
  "appointment_past",
  "already_cancelled",
  "already_checked_in",
  "already_completed",
  "doctor_inactive",
  "tenant_access_denied",
  "not_owner",
  "not_found",
  "already_paid",
  "not_payable",
  "amount_mismatch",
  "merchant_not_configured",
  "gateway_unreachable",
  "gateway_request_failed",
  "unauthorized",
  "forbidden",
] as const;

export function MyAppointments() {
  const t = useTranslations("Booking");
  const tb = useTranslations("Billing");
  const tr = useTranslations("Reviews");
  const tv = useTranslations("Visit");
  const tp = useTranslations("Patient");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const paymentFlag = searchParams.get("payment");

  const [appointments, setAppointments] = useState<AppointmentView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);

  // Phase 11 follow-up: the Upcoming / Past filter is URL state
  // (?filter=…), like the tab itself (?tab=…), so a reload restores
  // it instead of resetting to Upcoming. The setter preserves the
  // other params (tab, payment).
  const filter = resolveAppointmentFilter(searchParams.get("filter"));
  const setFilter = useCallback(
    (next: AppointmentFilter) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("filter", next);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );
  const upcomingCount = appointments ? filterAppointments(appointments, "upcoming").length : 0;
  const pastCount = appointments ? filterAppointments(appointments, "past").length : 0;
  const visible = appointments === null ? null : filterAppointments(appointments, filter);

  const [busyId, setBusyId] = useState<string | null>(null);

  // Phase 10: which completed visits already have a review (from
  // GET /api/patient/reviews), so the "rate this visit" prompt only
  // shows where a review is still possible; reviewingId opens the
  // form inline for one appointment at a time.
  const [reviewedIds, setReviewedIds] = useState<Set<string> | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Returning from the gateway: ?payment=success|failed (the callback
  // has already settled server-side; this only drives the banner).
  // Derived during render, never copied into state inside an effect.
  const [payDismissed, setPayDismissed] = useState(false);
  const payNotice: "success" | "failed" | null =
    !payDismissed && (paymentFlag === "success" || paymentFlag === "failed") ? paymentFlag : null;

  // Reschedule picker state (one appointment at a time).
  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [days, setDays] = useState<DayAvailability[]>([]);
  const [newDate, setNewDate] = useState<string | null>(null);
  const [newSlots, setNewSlots] = useState<DaySlot[]>([]);
  const [newTime, setNewTime] = useState<string | null>(null);

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/appointments");
      if (!res.ok) throw new Error("generic");
      const data = (await res.json()) as { appointments: AppointmentView[] };
      setAppointments(data.appointments);
    } catch {
      setAppointments([]);
      setError(t("errors.generic"));
    }
  }, [t]);

  const loadReviewed = useCallback(async () => {
    try {
      const res = await fetch("/api/patient/reviews");
      if (!res.ok) {
        setReviewedIds(new Set());
        return;
      }
      const data = (await res.json()) as { reviews: { appointmentId: string }[] };
      setReviewedIds(new Set(data.reviews.map((r) => r.appointmentId)));
    } catch {
      setReviewedIds(new Set());
    }
  }, []);

  /* Initial load: fetch inside the effect, set state only in callbacks. */
  useEffect(() => {
    let cancelled = false;
    fetch("/api/appointments")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("generic"))))
      .then((data: { appointments: AppointmentView[] }) => {
        if (!cancelled) setAppointments(data.appointments);
      })
      .catch(() => {
        if (!cancelled) {
          setAppointments([]);
          setError(t("errors.generic"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  // Phase 10: the reviewed-visit set loads alongside the list so the
  // review prompt is accurate on first paint. (Inline fetch with a
  // cancelled flag — the same pattern as the appointments load above.)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/patient/reviews")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { reviews: { appointmentId: string }[] }) => {
        if (!cancelled) setReviewedIds(new Set(data.reviews.map((r) => r.appointmentId)));
      })
      .catch(() => {
        if (!cancelled) setReviewedIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Tehran-anchored: slot times are Tehran wall time, so "past" must
  // come from slotDateTime() via isPastAppointment(), never from
  // browser-local setHours() — see lib/patient.ts.
  const isPast = (a: AppointmentView) => isPastAppointment(a);

  async function cancel(a: AppointmentView) {
    setError(null);
    setNotice(false);
    setBusyId(a.id);
    // Optimistic: mark cancelled now; roll back on error.
    setAppointments((prev) => prev?.map((x) => (x.id === a.id ? { ...x, status: "cancelled" as const } : x)) ?? prev);
    try {
      const res = await fetch(`/api/appointments/${a.id}/cancel`, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setNotice(true);
    } catch (err) {
      setAppointments((prev) => prev?.map((x) => (x.id === a.id ? { ...x, status: "booked" as const } : x)) ?? prev);
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function pay(a: AppointmentView) {
    setError(null);
    setNotice(false);
    setPayDismissed(true);
    setBusyId(a.id);
    try {
      const res = await fetch(`/api/payments/appointments/${a.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = (await res.json().catch(() => null)) as { payUrl?: string; error?: string } | null;
      if (!res.ok || !data?.payUrl) throw new Error(data?.error ?? "generic");
      // Hand the browser to the gateway (the in-app mock page in demo
      // mode); the callback settles and redirects back to this panel.
      window.location.assign(data.payUrl);
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      setBusyId(null);
      void load();
    }
  }

  async function openReschedule(a: AppointmentView) {
    setError(null);
    setNotice(false);
    setReschedulingId(a.id);
    setNewDate(null);
    setNewTime(null);
    setNewSlots([]);
    const today = new Date();
    const res = await fetch(`/api/doctors/${a.doctorId}/availability?from=${dateKeyOf(today)}&days=14`);
    const data = res.ok ? ((await res.json()) as { days: DayAvailability[] }) : { days: [] };
    setDays(data.days.filter((d) => d.free > 0));
  }

  useEffect(() => {
    if (!reschedulingId || !newDate) return;
    const appointment = appointments?.find((x) => x.id === reschedulingId);
    if (!appointment) return;
    let cancelled = false;
    fetch(`/api/doctors/${appointment.doctorId}/slots?date=${newDate}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setNewSlots(data ? (data.slots as DaySlot[]) : []);
      })
      .catch(() => {
        if (!cancelled) setNewSlots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [reschedulingId, newDate, appointments]);

  async function saveReschedule(a: AppointmentView) {
    if (!newDate || !newTime) return;
    setError(null);
    setBusyId(a.id);
    const before = { date: a.date, time: a.time };
    // Optimistic move; rolled back if the engine rejects the claim.
    setAppointments(
      (prev) => prev?.map((x) => (x.id === a.id ? { ...x, date: newDate, time: newTime } : x)) ?? prev,
    );
    try {
      const res = await fetch(`/api/appointments/${a.id}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: newDate, time: newTime }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setReschedulingId(null);
      setNotice(true);
    } catch (err) {
      setAppointments(
        (prev) => prev?.map((x) => (x.id === a.id ? { ...x, date: before.date, time: before.time } : x)) ?? prev,
      );
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  if (appointments === null) {
    return (
      <Card className="mt-5 p-6">
        <h2 className="text-lg font-black">{t("myTitle")}</h2>
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      </Card>
    );
  }

  return (
    <Card className="mt-5 p-6">
      <h2 className="text-lg font-black">{t("myTitle")}</h2>
      <div className="mt-3 flex gap-1.5" role="group" aria-label={t("myTitle")}>
        {(["upcoming", "past"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1.5 text-sm font-bold transition ${
              filter === f
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-surface text-muted hover:border-primary hover:text-foreground"
            }`}
          >
            {tp(f === "upcoming" ? "filterUpcoming" : "filterPast")} · {f === "upcoming" ? upcomingCount : pastCount}
          </button>
        ))}
      </div>
      {notice && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">
          <CheckCircle2 className="h-4 w-4" />
          {t("success")}
        </p>
      )}
      {payNotice === "success" && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">
          <CheckCircle2 className="h-4 w-4" />
          {tb("paymentSuccess")}
        </p>
      )}
      {payNotice === "failed" && (
        <p className="mt-3 text-sm text-danger">{tb("paymentFailed")}</p>
      )}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {visible !== null && visible.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            icon={<CalendarX className="h-6 w-6" />}
            title={t("myEmpty")}
            action={
              <ButtonLink href="/doctors" size="sm">
                {t("doctor")}…
              </ButtonLink>
            }
          />
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {(visible ?? []).map((a) => {
            const day = parseDateKey(a.date);
            const past = isPast(a);
            const actionable = a.status === "booked" && !past;
            // Payability is the shared isPayableAppointment rule: a
            // past slot is never payable (the visit is missed), so a
            // still-booked yesterday appointment shows as history
            // with no pay button — and the payment service enforces
            // the same rule for direct API calls.
            const payable = isPayableAppointment({
              status: a.status,
              paymentStatus: a.paymentStatus,
              dateKey: a.date,
              time: a.time,
            });
            // Phase 7: online visits get a room entry point while the
            // appointment is live (booked/checked_in) — but not once
            // the room is closed: the API reports the same effective
            // window the room page enforces (an in-progress room stays
            // open past the slot end), so a past slot no longer shows
            // a link that only leads to the closed page. An absent
            // roomWindow keeps the link, preserving the old behaviour.
            const joinable =
              a.visitType === "online" &&
              (a.status === "booked" || a.status === "checked_in") &&
              a.roomWindow !== "closed";
            return (
              <li key={a.id} className="rounded-2xl border border-border bg-background p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-extrabold">{a.doctorName[loc]}</p>
                    <p className="mt-0.5 text-sm text-muted">
                      {a.specialty[loc]} · {a.clinicName[loc]}
                    </p>
                    <p className="mt-1.5 text-sm font-semibold">
                      {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : a.date} ·{" "}
                      {formatTime(a.time, loc)}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <Badge
                      tone={a.status === "checked_in" ? "accent" : a.status === "cancelled" ? "muted" : "primary"}
                    >
                      {a.status === "booked"
                        ? t("statusBooked")
                        : a.status === "checked_in"
                          ? t("statusCheckedIn")
                          : a.status === "completed"
                            ? t("statusCompleted")
                            : t("statusCancelled")}
                    </Badge>
                    <Badge tone={a.visitType === "online" ? "accent" : "muted"}>
                      {a.visitType === "online" ? <Video className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
                      {t(a.visitType === "online" ? "online" : "inPerson")}
                    </Badge>
                    <Badge
                      tone={
                        a.paymentStatus === "paid"
                          ? "primary"
                          : a.paymentStatus === "failed"
                            ? "accent"
                            : "muted"
                      }
                    >
                      {tb(`payStatus.${a.paymentStatus}`)} ·{" "}
                      {a.feeToman.toLocaleString(locale === "fa" ? "fa-IR" : "en-US")} {tb("toman")}
                    </Badge>
                  </div>
                </div>

                {reschedulingId !== a.id && (actionable || payable || joinable) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {joinable && (
                      <ButtonLink size="sm" href={`/visit/${a.id}`}>
                        <Video className="h-4 w-4" />
                        {tv("joinVisit")}
                      </ButtonLink>
                    )}
                    {payable && (
                      <Button size="sm" disabled={busyId === a.id} onClick={() => void pay(a)}>
                        <CreditCard className="h-4 w-4" />
                        {tb("payNow")}
                      </Button>
                    )}
                    {actionable && (
                      <>
                        <Button size="sm" variant="outline" disabled={busyId === a.id} onClick={() => void cancel(a)}>
                          <CalendarX className="h-4 w-4" />
                          {t("cancel")}
                        </Button>
                        <Button size="sm" variant="outline" disabled={busyId === a.id} onClick={() => void openReschedule(a)}>
                          <MoveRight className="h-4 w-4 rtl:rotate-180" />
                          {t("reschedule")}
                        </Button>
                      </>
                    )}
                  </div>
                )}

                {reschedulingId === a.id && (
                  <div className="mt-4 rounded-2xl bg-surface-muted p-3.5">
                    <p className="text-sm font-bold">{t("rescheduleTitle")}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {days.map((d) => {
                        const date = parseDateKey(d.dateKey);
                        if (!date) return null;
                        return (
                          <button
                            key={d.dateKey}
                            type="button"
                            onClick={() => {
                              setNewDate(d.dateKey);
                              setNewTime(null);
                              setNewSlots([]);
                            }}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                              newDate === d.dateKey
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-surface hover:border-primary"
                            }`}
                          >
                            {formatWeekday(date, loc)} {formatDate(date, loc)}
                          </button>
                        );
                      })}
                    </div>
                    {newDate && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {newSlots
                          .filter((s) => s.available)
                          .map((s) => (
                            <button
                              key={s.time}
                              type="button"
                              onClick={() => setNewTime(s.time)}
                              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                                newTime === s.time
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-surface hover:border-primary"
                              }`}
                            >
                              {formatTime(s.time, loc)}
                            </button>
                          ))}
                      </div>
                    )}
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" disabled={!newDate || !newTime || busyId === a.id} onClick={() => void saveReschedule(a)}>
                        {t("saveReschedule")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setReschedulingId(null)}>
                        {t("back")}
                      </Button>
                    </div>
                  </div>
                )}
                {/* Phase 10: verified review prompt — only for a
                    completed visit that has no review yet. */}
                {a.status === "completed" && reviewedIds && !reviewedIds.has(a.id) && (
                  <div className="mt-3">
                    {reviewingId === a.id ? (
                      <ReviewForm
                        doctorId={a.doctorId}
                        visits={[{ appointmentId: a.id, dateKey: a.date, time: a.time }]}
                        onSubmitted={() => {
                          setReviewingId(null);
                          void loadReviewed();
                        }}
                      />
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setReviewingId(a.id)}>
                        <Star className="h-4 w-4" />
                        {tr("rateVisit")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
