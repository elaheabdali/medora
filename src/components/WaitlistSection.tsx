"use client";

import { BellRing } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatDate, formatWeekday, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";
import { Button, ButtonLink } from "./ui/Button";
import { EmptyState } from "./EmptyState";

/**
 * The patient's own waitlist (Phase 10), shown under "My
 * appointments". Notified entries link straight to the doctor's
 * booking page so the freed slot is one tap away; leaving the queue
 * is always one tap too.
 */

interface WaitlistEntryItem {
  id: string;
  doctorId: string;
  doctorName: { fa: string; en: string };
  dateKey: string;
  status: "waiting" | "notified" | "booked" | "cancelled";
  createdAt: number;
}

export function WaitlistSection() {
  const t = useTranslations("Waitlist");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [entries, setEntries] = useState<WaitlistEntryItem[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/waitlist");
      if (!res.ok) {
        setEntries([]);
        return;
      }
      const data = (await res.json()) as { entries: WaitlistEntryItem[] };
      setEntries(data.entries);
    } catch {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    // Initial load inline (promise chain + cancelled flag) so the
    // fetch is not a setState call inside the effect body.
    let cancelled = false;
    fetch("/api/waitlist")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { entries: WaitlistEntryItem[] }) => {
        if (!cancelled) setEntries(data.entries);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function leave(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/waitlist/${id}`, { method: "DELETE" });
      if (res.ok) await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="mt-5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <BellRing className="h-5 w-5 text-primary" />
        {t("myWaitlist")}
      </h2>
      {entries === null ? (
        <p className="mt-2 text-sm text-muted">…</p>
      ) : entries.length === 0 ? (
        <div className="mt-4">
          <EmptyState icon={<BellRing className="h-6 w-6" />} title={t("empty")} />
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {entries.map((entry) => {
            const day = parseDateKey(entry.dateKey);
            return (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                <div>
                  <p className="font-extrabold">{entry.doctorName[loc]}</p>
                  <p className="mt-0.5 text-sm text-muted">
                    {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : entry.dateKey}
                  </p>
                  <Badge tone={entry.status === "notified" ? "accent" : "muted"}>
                    {entry.status === "notified" ? t("notified") : t("waiting")}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  {entry.status === "notified" && (
                    <ButtonLink size="sm" href={`/doctors/${entry.doctorId}`}>
                      {t("bookNow")}
                    </ButtonLink>
                  )}
                  <Button size="sm" variant="outline" disabled={busyId === entry.id} onClick={() => void leave(entry.id)}>
                    {t("leave")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
