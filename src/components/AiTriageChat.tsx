"use client";

import { AlertTriangle, RotateCcw, Send, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, formatFee, formatTime, parseDateKey } from "@/lib/dates";
import type { LocalizedText } from "@/lib/types";
import { Badge, Card } from "./ui/Card";
import { Button, ButtonLink } from "./ui/Button";
import { Input } from "./ui/Field";

/**
 * AI triage chat (Phase 9) for the patient panel.
 *
 * The chat is stateless on the server: every turn sends the whole
 * transcript to POST /api/ai/triage and renders the next reply, the
 * quick-reply chips and — at the end — the recommended specialty with
 * ranked doctors and booking links. A red-flag reply is rendered as
 * an emergency banner instead of a booking suggestion, and the
 * disclaimer + Demo AI badge are always visible: this chat is not a
 * medical diagnosis.
 */

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  redFlag?: boolean;
  result?: TriageResult;
}

interface TriageDoctor {
  id: string;
  name: LocalizedText;
  specialtyId: string;
  feeToman: number;
  /** Live average from real reviews; null while unreviewed. */
  rating: number | null;
  reviewsCount: number;
  earliestDateKey: string | null;
  earliestTime: string | null;
}

interface TriageResult {
  symptomId: string;
  specialtyId: string;
  specialtyName: LocalizedText;
  urgency: string;
  doctors: TriageDoctor[];
}

interface TriageReply {
  text: LocalizedText;
  chips: { id: string; label: LocalizedText }[];
  done: boolean;
  redFlag: boolean;
  result?: TriageResult;
  provider?: string;
}

interface SymptomOption {
  id: string;
  label: LocalizedText;
  specialtyId: string;
}

const ERROR_KEYS = ["invalid_input", "unauthorized", "forbidden", "rate_limited", "llm_not_configured"] as const;

export function AiTriageChat() {
  const t = useTranslations("Ai");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [messages, setMessages] = useState<ChatMessage[]>([{ role: "assistant", text: t("triageGreeting") }]);
  const [chips, setChips] = useState<{ id: string; label: LocalizedText }[]>([]);
  const [initialChips, setInitialChips] = useState<{ id: string; label: LocalizedText }[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  // Initial quick-reply chips: the common symptoms from the catalog.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/symptoms")
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { symptoms: SymptomOption[]; commonIds: string[] };
        if (cancelled) return;
        const byId = new Map(data.symptoms.map((s) => [s.id, s]));
        const common = (data.commonIds ?? []).flatMap((id) => {
          const symptom = byId.get(id);
          return symptom ? [{ id: symptom.id, label: symptom.label }] : [];
        });
        setInitialChips(common);
        setChips(common);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setError(null);
    setInput("");
    setChips([]);
    const nextMessages: ChatMessage[] = [...messages, { role: "user", text: trimmed }];
    setMessages(nextMessages);
    setBusy(true);
    try {
      const res = await fetch("/api/ai/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, text: m.text })),
          locale,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const reply = (await res.json()) as TriageReply;
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: reply.text[loc], redFlag: reply.redFlag, result: reply.result },
      ]);
      setChips(reply.chips ?? []);
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setMessages([{ role: "assistant", text: t("triageGreeting") }]);
    setChips(initialChips);
    setError(null);
    setInput("");
  }

  return (
    <Card className="mt-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-black">
            <Sparkles className="h-5 w-5 text-primary" />
            {t("triageTitle")}
            <Badge tone="primary">{t("demoBadge")}</Badge>
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted">{t("triageSubtitle")}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={reset}>
          <RotateCcw className="h-4 w-4" />
          {t("triageReset")}
        </Button>
      </div>
      <p className="mt-3 rounded-xl bg-accent-muted px-3 py-2 text-xs leading-5 text-accent">{t("disclaimer")}</p>

      <div className="mt-4 space-y-3" aria-live="polite">
        {messages.map((message, i) => (
          <div key={i} className={message.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={
                message.role === "user"
                  ? "max-w-[85%] rounded-2xl rounded-ee-sm bg-primary px-3.5 py-2.5 text-sm leading-6 text-white"
                  : message.redFlag
                    ? "max-w-[95%] rounded-2xl rounded-es-sm border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-sm leading-6 text-danger"
                    : "max-w-[85%] rounded-2xl rounded-es-sm bg-surface-muted px-3.5 py-2.5 text-sm leading-6"
              }
            >
              {message.redFlag && (
                <p className="mb-1 flex items-center gap-1.5 font-extrabold">
                  <AlertTriangle className="h-4 w-4" />
                  {t("triageEmergencyTitle")}
                </p>
              )}
              <p>{message.text}</p>
              {message.result && (
                <div className="mt-3 space-y-2">
                  <p className="font-extrabold">{t("triageResultTitle")}: {message.result.specialtyName[loc]}</p>
                  {message.result.doctors.map((doctor) => {
                    const day = doctor.earliestDateKey ? parseDateKey(doctor.earliestDateKey) : null;
                    return (
                      <div key={doctor.id} className="rounded-xl bg-background p-3">
                        <p className="font-bold">{doctor.name[loc]}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {formatFee(doctor.feeToman, loc)} · ★{" "}
                          {doctor.rating === null ? "—" : doctor.rating.toFixed(1)}
                          {day && doctor.earliestTime
                            ? ` · ${formatDate(day, loc)} ${formatTime(doctor.earliestTime, loc)}`
                            : ""}
                        </p>
                        <div className="mt-2">
                          <ButtonLink size="sm" href={`/doctors/${doctor.id}`}>
                            {t("triageBook")}
                          </ButtonLink>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <p className="text-sm text-muted">{t("triageThinking")}</p>}
        <div ref={bottomRef} />
      </div>

      {chips.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={busy}
              onClick={() => void send(chip.label[loc])}
              className="rounded-full border border-primary/40 bg-primary-muted px-3 py-1.5 text-sm font-semibold text-primary transition hover:opacity-80 disabled:opacity-50"
            >
              {chip.label[loc]}
            </button>
          ))}
        </div>
      )}

      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t("triagePlaceholder")}
          aria-label={t("triagePlaceholder")}
          disabled={busy}
        />
        <Button type="submit" disabled={busy || input.trim() === ""}>
          <Send className="h-4 w-4" />
          {t("triageSend")}
        </Button>
      </form>
    </Card>
  );
}
