"use client";

import { Bell, CheckCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";

/**
 * Live notifications feed (Phase 4).
 *
 * Data comes from two channels with one source of truth:
 * - GET /api/patient/notifications — the persisted feed (survives
 *   reconnects; unread items are never lost).
 * - EventSource on /api/patient/notifications/stream — a live hint that
 *   prepends new events the moment the server emits them (booking
 *   lifecycle actions, the next-appointment reminder on connect).
 * Mark-as-read (one or all) goes through the same API and updates the
 * local list optimistically, rolling back from a refetch on error.
 */

interface PatientNotification {
  id: string;
  type: string;
  title: { fa: string; en: string };
  body: { fa: string; en: string };
  read: boolean;
  createdAt: number;
}

export function NotificationsFeed() {
  const t = useTranslations("Patient");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [items, setItems] = useState<PatientNotification[] | null>(null);
  const [live, setLive] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);

  const unread = items?.filter((n) => !n.read).length ?? 0;

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/patient/notifications");
      if (!res.ok) throw new Error("load");
      const data = (await res.json()) as { notifications: PatientNotification[] };
      setItems(data.notifications);
    } catch {
      setItems((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/patient/notifications")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { notifications: PatientNotification[] }) => {
        if (!cancelled) setItems(data.notifications);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });

    const source = new EventSource("/api/patient/notifications/stream");
    sourceRef.current = source;
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data as string) as
          | { type: "init"; notifications: PatientNotification[] }
          | { type: "notification"; notification: PatientNotification };
        if (payload.type === "init") {
          setItems(payload.notifications);
        } else if (payload.type === "notification") {
          setItems((prev) => {
            const base = prev ?? [];
            if (base.some((n) => n.id === payload.notification.id)) return base;
            return [payload.notification, ...base];
          });
        }
      } catch {
        // Malformed frame: the persisted feed stays authoritative.
      }
    };
    return () => {
      cancelled = true;
      source.close();
      sourceRef.current = null;
    };
  }, []);

  async function markRead(id?: string) {
    setItems((prev) => prev?.map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n)) ?? prev);
    try {
      const res = await fetch("/api/patient/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : {}),
      });
      if (!res.ok) throw new Error("read");
    } catch {
      void load();
    }
  }

  return (
    <Card className="mt-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Bell className="h-5 w-5 text-primary" />
          {t("notificationsTitle")}
          {unread > 0 && (
            <Badge tone="accent">
              {unread} {t("unread")}
            </Badge>
          )}
        </h2>
        <div className="flex items-center gap-2">
          {live && (
            <span className="flex items-center gap-1.5 text-xs font-bold text-primary">
              <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
              {t("liveConnected")}
            </span>
          )}
          {unread > 0 && (
            <Button size="sm" variant="outline" onClick={() => void markRead()}>
              <CheckCheck className="h-4 w-4" />
              {t("markAllRead")}
            </Button>
          )}
        </div>
      </div>
      {items === null ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : items.length === 0 ? (
        <p className="mt-3 leading-7 text-muted">{t("notificationsEmpty")}</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {items.map((n) => (
            <li
              key={n.id}
              className={`rounded-2xl border p-3.5 ${n.read ? "border-border bg-background" : "border-primary/40 bg-primary-muted/40"}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold">{n.title[loc]}</p>
                  <p className="mt-0.5 text-sm leading-6 text-muted">{n.body[loc]}</p>
                </div>
                {!n.read && (
                  <Button size="sm" variant="ghost" onClick={() => void markRead(n.id)}>
                    {t("markRead")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
