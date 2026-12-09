"use client";

import { CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, CreditCard, LogIn } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@/i18n/navigation";
import {
  addDays,
  dateKeyOf,
  formatDate,
  formatDayNumber,
  formatFee,
  formatMonthTitle,
  formatTime,
  formatWeekday,
  fromJalaliParts,
  toJalaliParts,
} from "@/lib/dates";
import type { VisitType } from "@/lib/types";
import { Button, ButtonLink } from "./ui/Button";
import { WaitlistButton } from "./WaitlistButton";

/**
 * Booking calendar (Phase 3 UI).
 *
 * One underlying date model (local Gregorian Date / date keys) with two
 * calendar faces: FA renders a Jalali month grid (Saturday-first week),
 * EN renders the Gregorian month (Sunday-first). Availability dots come
 * from /api/doctors/:id/availability, the day's slots from
 * /api/doctors/:id/slots.
 *
 * Booking is optimistic: confirming immediately marks the slot taken in
 * local state; if the API answers with an error (slot_taken after a
 * race, in_the_past, …) the local change is rolled back, the slots are
 * refetched, and the localised error is shown.
 */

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
  "not_owner",
  "not_found",
  "already_paid",
  "not_payable",
  "merchant_not_configured",
  "gateway_unreachable",
  "gateway_request_failed",
  "unauthorized",
  "forbidden",
] as const;

export function BookingCalendar({
  doctorId,
  doctorName,
  clinicName,
  feeToman,
  visitTypes,
}: {
  doctorId: string;
  doctorName: string;
  clinicName: string;
  feeToman: number;
  visitTypes: VisitType[];
}) {
  const t = useTranslations("Booking");
  const tb = useTranslations("Billing");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const isFa = loc === "fa";

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const [viewAnchor, setViewAnchor] = useState<Date>(today);
  const [selected, setSelected] = useState<Date>(today);
  const [availability, setAvailability] = useState<Map<string, DayAvailability>>(new Map());
  const [slots, setSlots] = useState<DaySlot[]>([]);
  const [slotsKey, setSlotsKey] = useState<string | null>(null);
  /** Waitlist pre-checks for the selected day (from the slots response). */
  const [dayFlags, setDayFlags] = useState({ hasBooking: false, alreadyWaiting: false, hasFutureSlot: false });
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [visitType, setVisitType] = useState<VisitType>(visitTypes[0] ?? "in-person");
  const [step, setStep] = useState<"pick" | "confirm" | "done">("pick");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<{ role: string } | null | undefined>(undefined);
  /** Phase 6: the appointment created by the last successful booking. */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  /** Slots this client has optimistically claimed (rolled back on error). */
  const [optimisticTaken, setOptimisticTaken] = useState<Set<string>>(new Set());

  /* Visible month grid: 42 cells starting at the locale week start. */
  const grid = useMemo(() => {
    let first: Date;
    let offset: number;
    if (isFa) {
      const parts = toJalaliParts(viewAnchor);
      first = fromJalaliParts(parts.jy, parts.jm, 1);
      offset = (first.getDay() - 6 + 7) % 7; // week starts on Saturday
    } else {
      first = new Date(viewAnchor.getFullYear(), viewAnchor.getMonth(), 1);
      offset = first.getDay(); // week starts on Sunday
    }
    const start = addDays(first, -offset);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [viewAnchor, isFa]);

  const inViewMonth = useCallback(
    (date: Date) => {
      if (isFa) {
        const a = toJalaliParts(viewAnchor);
        const b = toJalaliParts(date);
        return a.jy === b.jy && a.jm === b.jm;
      }
      return date.getFullYear() === viewAnchor.getFullYear() && date.getMonth() === viewAnchor.getMonth();
    },
    [viewAnchor, isFa],
  );

  const moveMonth = (delta: number) => {
    if (isFa) {
      const parts = toJalaliParts(viewAnchor);
      const jm = parts.jm + delta;
      const jy = parts.jy + Math.floor((jm - 1) / 12);
      const wrapped = (((jm - 1) % 12) + 12) % 12 + 1;
      setViewAnchor(fromJalaliParts(jy, wrapped, 1));
    } else {
      setViewAnchor(new Date(viewAnchor.getFullYear(), viewAnchor.getMonth() + delta, 1));
    }
  };

  const monthTitle = useMemo(() => {
    if (isFa) return formatMonthTitle(0, 0, "fa", toJalaliParts(viewAnchor));
    return formatMonthTitle(viewAnchor.getFullYear(), viewAnchor.getMonth(), "en");
  }, [viewAnchor, isFa]);

  const weekdayHeaders = useMemo(() => {
    // Reference week: 2026-12-05 is a Saturday, 2026-12-06 a Sunday.
    const base = isFa ? new Date(2026, 11, 5) : new Date(2026, 11, 6);
    const fmt = new Intl.DateTimeFormat(isFa ? "fa-IR" : "en-US", { weekday: "short" });
    return Array.from({ length: 7 }, (_, i) => fmt.format(addDays(base, i)));
  }, [isFa]);

  /* Who is signed in? (undefined = still loading, null = anonymous) */
  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setMe(data?.user ? { role: data.user.role as string } : null))
      .catch(() => setMe(null));
  }, []);

  /* Availability for the visible grid. */
  useEffect(() => {
    const from = dateKeyOf(grid[0]);
    fetch(`/api/doctors/${doctorId}/availability?from=${from}&days=42`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setAvailability(new Map((data.days as DayAvailability[]).map((d) => [d.dateKey, d])));
      })
      .catch(() => setAvailability(new Map()));
  }, [doctorId, grid, refreshTick]);

  /* Slots for the selected day. Loading is derived: slots are "loading"
     until a response lands for the currently selected day key. */
  const selectedKey = dateKeyOf(selected);
  const slotsLoading = slotsKey !== selectedKey;
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/doctors/${doctorId}/slots?date=${selectedKey}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setSlots(data ? (data.slots as DaySlot[]) : []);
        setSlotsKey(selectedKey);
        setDayFlags({
          hasBooking: data?.hasBooking === true,
          alreadyWaiting: data?.alreadyWaiting === true,
          hasFutureSlot: data?.hasFutureSlot === true,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setSlots([]);
        setSlotsKey(selectedKey);
        setDayFlags({ hasBooking: false, alreadyWaiting: false, hasFutureSlot: false });
      });
    return () => {
      cancelled = true;
    };
  }, [doctorId, selectedKey, refreshTick]);

  const errorMessage = (code: string | undefined) => {
    const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
    return t(`errors.${key}`);
  };

  async function confirmBooking() {
    if (!selectedTime) return;
    const key = `${selectedKey}|${selectedTime}`;
    // Optimistic claim: the slot disappears from the picker immediately.
    setOptimisticTaken((prev) => new Set(prev).add(key));
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doctorId, date: selectedKey, time: selectedTime, visitType }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const data = (await res.json().catch(() => null)) as { appointment?: { id: string } } | null;
      setCreatedId(data?.appointment?.id ?? null);
      setStep("done");
      setRefreshTick((n) => n + 1);
    } catch (err) {
      // Roll back the optimistic claim and show the localised reason.
      setOptimisticTaken((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      setStep("pick");
      setRefreshTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  /* Phase 6: pay the just-booked visit fee straight from the success
     step — same initiation endpoint as My Appointments' Pay action. */
  async function payNow() {
    if (!createdId) return;
    setPayBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/appointments/${createdId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = (await res.json().catch(() => null)) as { payUrl?: string; error?: string } | null;
      if (!res.ok || !data?.payUrl) throw new Error(data?.error ?? "generic");
      window.location.assign(data.payUrl);
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      setPayBusy(false);
    }
  }

  const selectedAvail = availability.get(selectedKey);
  const isPastDay = selected < today;

  return (
    <div>
      <h2 className="flex items-center gap-2 font-bold">
        <CalendarCheck className="h-5 w-5 text-primary" />
        {t("title")}
      </h2>
      <p className="mt-1.5 text-sm text-muted">{t("subtitle")}</p>

      {step === "done" ? (
        <div className="mt-5 rounded-2xl bg-primary-muted p-4">
          <p className="flex items-center gap-2 font-bold text-primary">
            <CheckCircle2 className="h-5 w-5" />
            {t("success")}
          </p>
          <p className="mt-2 text-sm">
            {doctorName} — {formatWeekday(selected, loc)} {formatDate(selected, loc)} ·{" "}
            {formatTime(selectedTime ?? "", loc)}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {createdId && (
              <Button size="sm" disabled={payBusy} onClick={() => void payNow()}>
                <CreditCard className="h-4 w-4" />
                {tb("payNow")} · {formatFee(feeToman, loc)}
              </Button>
            )}
            <ButtonLink href="/panel/patient" size="sm" variant={createdId ? "outline" : undefined}>
              {t("viewMyAppointments")}
            </ButtonLink>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setStep("pick");
                setSelectedTime(null);
                setCreatedId(null);
              }}
            >
              {t("back")}
            </Button>
          </div>
          {error && step === "done" && <p className="mt-3 text-sm text-danger">{error}</p>}
        </div>
      ) : step === "confirm" ? (
        <div className="mt-5">
          <h3 className="font-bold">{t("confirmTitle")}</h3>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("doctor")}</dt>
              <dd className="font-semibold">{doctorName}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("clinic")}</dt>
              <dd className="font-semibold">{clinicName}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("date")}</dt>
              <dd className="font-semibold">
                {formatWeekday(selected, loc)} — {formatDate(selected, loc)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("time")}</dt>
              <dd className="font-semibold">{formatTime(selectedTime ?? "", loc)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("visitType")}</dt>
              <dd className="font-semibold">{t(visitType === "online" ? "online" : "inPerson")}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-border pt-2">
              <dt className="text-muted">{t("fee")}</dt>
              <dd className="font-bold">
                {formatFee(feeToman, loc)} {t("toman")}
              </dd>
            </div>
          </dl>
          {error && <p className="mt-3 text-sm text-danger">{error}</p>}
          <div className="mt-4 flex gap-2">
            <Button onClick={confirmBooking} disabled={busy} className="flex-1">
              {t("confirm")}
            </Button>
            <Button variant="outline" onClick={() => setStep("pick")} disabled={busy}>
              {t("back")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Month navigation */}
          <div className="mt-5 flex items-center justify-between">
            <button
              type="button"
              aria-label="previous month"
              onClick={() => moveMonth(-1)}
              className="rounded-lg border border-border p-1.5 transition hover:bg-surface-muted"
            >
              <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
            </button>
            <p className="font-bold">{monthTitle}</p>
            <button
              type="button"
              aria-label="next month"
              onClick={() => moveMonth(1)}
              className="rounded-lg border border-border p-1.5 transition hover:bg-surface-muted"
            >
              <ChevronRight className="h-4 w-4 rtl:rotate-180" />
            </button>
          </div>

          {/* Calendar grid */}
          <div className="mt-3 grid grid-cols-7 gap-1 text-center">
            {weekdayHeaders.map((label, i) => (
              <span key={i} className="py-1 text-[11px] font-bold text-muted">
                {label}
              </span>
            ))}
            {grid.map((date) => {
              const key = dateKeyOf(date);
              const avail = availability.get(key);
              const isPast = date < today;
              const isSelected = key === selectedKey;
              const isToday = key === dateKeyOf(today);
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isPast}
                  onClick={() => {
                    setSelected(date);
                    setViewAnchor(date);
                    setSelectedTime(null);
                  }}
                  title={avail && avail.free === 0 ? t("fullyBooked") : avail ? undefined : t("dayOff")}
                  className={`relative flex flex-col items-center rounded-xl px-0.5 py-1.5 text-sm transition ${
                    isSelected
                      ? "bg-primary font-black text-primary-foreground"
                      : isPast
                        ? "text-muted opacity-40"
                        : "hover:bg-surface-muted"
                  } ${inViewMonth(date) ? "" : "opacity-35"}`}
                >
                  <span className={isToday && !isSelected ? "font-black text-primary" : ""}>
                    {formatDayNumber(date, loc)}
                  </span>
                  <span
                    aria-hidden
                    className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                      !avail || isPast
                        ? "bg-transparent"
                        : avail.free > 0
                          ? isSelected
                            ? "bg-primary-foreground"
                            : "bg-primary"
                          : "bg-danger"
                    }`}
                  />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setSelected(today);
              setViewAnchor(today);
              setSelectedTime(null);
            }}
            className="mt-2 text-xs font-bold text-primary transition hover:opacity-80"
          >
            {t("today")}
          </button>

          {/* Visit type */}
          {visitTypes.length > 1 && (
            <div className="mt-4">
              <p className="text-sm font-bold">{t("visitType")}</p>
              <div className="mt-2 flex gap-2">
                {visitTypes.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setVisitType(type)}
                    className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition ${
                      visitType === type
                        ? "border-primary bg-primary-muted text-primary"
                        : "border-border hover:bg-surface-muted"
                    }`}
                  >
                    {t(type === "online" ? "online" : "inPerson")}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Day slots */}
          <div className="mt-4">
            <p className="text-sm font-bold">
              {t("slotsFor")} {formatWeekday(selected, loc)} — {formatDate(selected, loc)}
            </p>
            {slotsLoading ? (
              <p className="mt-2 text-sm text-muted">{t("loading")}</p>
            ) : slots.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{isPastDay ? t("errors.in_the_past") : t("noSlots")}</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {slots.map((slot) => {
                  const taken = !slot.available || optimisticTaken.has(`${selectedKey}|${slot.time}`);
                  const active = selectedTime === slot.time;
                  return (
                    <button
                      key={slot.time}
                      type="button"
                      disabled={taken}
                      onClick={() => setSelectedTime(slot.time)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : taken
                            ? "border-border bg-surface-muted text-muted line-through opacity-60"
                            : "border-border hover:border-primary hover:bg-primary-muted"
                      }`}
                    >
                      {formatTime(slot.time, loc)}
                    </button>
                  );
                })}
              </div>
            )}
            {selectedAvail && selectedAvail.free === 0 && !slotsLoading && slots.length > 0 && (
              <>
                {/* A day whose slots are all past is over, not full: no
                    waitlist block — a join there can only fail with
                    `date_in_past` (the live Dec 9 case). */}
                {dayFlags.hasFutureSlot ? (
                  <>
                    <p className="mt-2 text-xs font-semibold text-danger">{t("fullyBooked")}</p>
                    {/* Phase 10: a full day offers the waitlist instead of a dead end. */}
                    {me?.role === "patient" && (
                      <WaitlistButton
                        doctorId={doctorId}
                        dateKey={selectedKey}
                        disabledReason={
                          dayFlags.hasBooking ? "already_booked" : dayFlags.alreadyWaiting ? "already_waiting" : null
                        }
                      />
                    )}
                  </>
                ) : (
                  <p className="mt-2 text-xs font-semibold text-muted">{t("dayOver")}</p>
                )}
              </>
            )}
          </div>

          {error && <p className="mt-3 text-sm text-danger">{error}</p>}

          {/* Confirm entry point */}
          <div className="mt-4">
            {me === undefined ? (
              <p className="text-sm text-muted">{t("loading")}</p>
            ) : me === null ? (
              <div className="rounded-2xl bg-accent-muted p-3.5">
                <p className="text-sm font-semibold">{t("loginRequired")}</p>
                <Link
                  href="/login"
                  className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-sm font-bold text-accent-foreground transition hover:opacity-90"
                >
                  <LogIn className="h-4 w-4" />
                  {t("login")}
                </Link>
              </div>
            ) : me.role !== "patient" ? (
              <p className="text-sm text-danger">{t("errors.forbidden")}</p>
            ) : (
              <Button className="w-full" disabled={!selectedTime} onClick={() => setStep("confirm")}>
                {t("confirmTitle")}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
