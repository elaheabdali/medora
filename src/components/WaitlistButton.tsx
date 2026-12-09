"use client";

import { BellRing } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "./ui/Button";

/**
 * Waitlist join button (Phase 10), shown by the booking calendar
 * only when the selected day is fully booked. One join per patient
 * per doctor per day — the API answers 409 `already_waiting` on a
 * duplicate, and the button flips to the joined state.
 */

const WAITLIST_ERROR_KEYS = [
  "slots_available",
  "already_waiting",
  "already_booked",
  "not_working_day",
  "date_in_past",
  "doctor_inactive",
  "not_found",
  "not_owner",
  "generic",
] as const;

/**
 * Waitlist join button (Phase 10), shown by the booking calendar
 * only when the selected day is fully booked. One join per patient
 * per doctor per day — the API answers 409 `already_waiting` on a
 * duplicate, and the button flips to the joined state.
 *
 * `disabledReason` is set by the calendar from the slots response
 * BEFORE the user can click: a patient who already holds a booking
 * that day (`already_booked`) or is already waiting for it
 * (`already_waiting`) gets a disabled button with the reason shown
 * next to it, instead of a clickable button whose only possible
 * answer is a rejection. A rejection that still arrives after a
 * click (a race — e.g. a booking made in another tab) is shown the
 * same way, in the error line below the button.
 */
export function WaitlistButton({
  doctorId,
  dateKey,
  disabledReason = null,
}: {
  doctorId: string;
  dateKey: string;
  disabledReason?: "already_booked" | "already_waiting" | null;
}) {
  const t = useTranslations("Waitlist");
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function join() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doctorId, dateKey }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        const key = (WAITLIST_ERROR_KEYS as readonly string[]).includes(data?.error ?? "") ? (data?.error as string) : "generic";
        throw new Error(key);
      }
      setJoined(true);
    } catch (err) {
      setError(t(`errors.${err instanceof Error ? err.message : "generic"}`));
    } finally {
      setBusy(false);
    }
  }

  if (joined) {
    return (
      <p className="mt-2 flex items-center gap-1.5 text-xs font-bold text-primary">
        <BellRing className="h-4 w-4" />
        {t("joined")}
      </p>
    );
  }
  if (disabledReason) {
    return (
      <div className="mt-2">
        <Button size="sm" variant="outline" disabled>
          <BellRing className="h-4 w-4" />
          {t("join")}
        </Button>
        <p className="mt-1.5 text-xs font-semibold text-danger">{t(`errors.${disabledReason}`)}</p>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void join()}>
        <BellRing className="h-4 w-4" />
        {busy ? t("joining") : t("join")}
      </Button>
      {error && <p className="mt-1.5 text-xs font-semibold text-danger">{error}</p>}
    </div>
  );
}
