"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarCheck, CheckCircle2, Clock, Pill, Plus, Save, Sparkles, Trash2, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { SLOT_MINUTE_CHOICES } from "@/lib/schedule";
import type { VisitSummaryContent } from "@/lib/ai";
import { AiVisitSummary } from "./AiVisitSummary";
import { Badge, Card } from "./ui/Card";
import { Button, ButtonLink } from "./ui/Button";
import { FieldLabel, Input, Select, Textarea } from "./ui/Field";

/**
 * Doctor panel (Phase 5): own appointment queue (today / upcoming /
 * history) with complete-visit + prescription, own patient list, and
 * the working-hours editor. Everything is fetched from the doctor APIs,
 * which derive the doctor from the session — this component never sends
 * a doctor id. Schedule edits show the affected-bookings warning the
 * API returns; nothing is silently cancelled.
 */

interface StaffAppointment {
  id: string;
  patientId: string;
  patientName: { fa: string; en: string };
  doctorName: { fa: string; en: string };
  date: string;
  time: string;
  visitType: "in-person" | "online";
  status: "booked" | "checked_in" | "cancelled" | "completed";
}

interface DoctorPatient {
  patientId: string;
  name: { fa: string; en: string };
  visits: number;
  completedVisits: number;
  lastVisitDateKey: string;
}

interface RxItem {
  nameFa: string;
  nameEn: string;
  dosage: string;
  instructionsFa: string;
  instructionsEn: string;
}

const ERROR_KEYS = [
  "invalid_input",
  "invalid_schedule",
  "invalid_weekday",
  "invalid_hours",
  "invalid_slot_minutes",
  "not_found",
  "not_owner",
  "forbidden",
  "tenant_access_denied",
  "already_cancelled",
  "already_checked_in",
  "already_completed",
  "unauthorized",
] as const;

const EMPTY_ITEM: RxItem = { nameFa: "", nameEn: "", dosage: "", instructionsFa: "", instructionsEn: "" };

interface ScheduleDay {
  weekday: number;
  start: string | null;
  end: string | null;
  slotMinutes: number;
}

/** One round-trip for everything the doctor panel renders. */
async function fetchDoctorData(): Promise<{
  queue: { today: StaffAppointment[]; upcoming: StaffAppointment[]; history: StaffAppointment[] };
  patients: DoctorPatient[];
  schedule: ScheduleDay[];
}> {
  const [queueRes, patientsRes, scheduleRes] = await Promise.all([
    fetch("/api/doctor/queue"),
    fetch("/api/doctor/patients"),
    fetch("/api/doctor/schedule"),
  ]);
  if (!queueRes.ok || !patientsRes.ok || !scheduleRes.ok) throw new Error("generic");
  const patientsData = (await patientsRes.json()) as { patients: DoctorPatient[] };
  const scheduleData = (await scheduleRes.json()) as { schedule: ScheduleDay[] };
  return { queue: await queueRes.json(), patients: patientsData.patients, schedule: scheduleData.schedule };
}

/* ---------------- schedule form schema ---------------- */

const scheduleFormSchema = z.object({
  days: z.array(
    z.object({
      weekday: z.number().int().min(0).max(6),
      enabled: z.boolean(),
      start: z.string(),
      end: z.string(),
      slotMinutes: z.number().int(),
    }),
  ).length(7),
});

type ScheduleFormValues = z.infer<typeof scheduleFormSchema>;

const DISPLAY_ORDER = [6, 0, 1, 2, 3, 4, 5]; // Saturday first

export function DoctorPanel() {
  const t = useTranslations("Staff");
  const tv = useTranslations("Visit");
  const ta = useTranslations("Ai");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [queue, setQueue] = useState<{ today: StaffAppointment[]; upcoming: StaffAppointment[]; history: StaffAppointment[] } | null>(null);
  const [patients, setPatients] = useState<DoctorPatient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Complete-visit form state (one appointment at a time).
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [items, setItems] = useState<RxItem[]>([{ ...EMPTY_ITEM }]);
  const [notesFa, setNotesFa] = useState("");
  const [notesEn, setNotesEn] = useState("");
  // Phase 9: raw visit notes + the AI summary preview/saved summary.
  const [visitNotesFa, setVisitNotesFa] = useState("");
  const [visitNotesEn, setVisitNotesEn] = useState("");
  const [preview, setPreview] = useState<VisitSummaryContent | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [savedSummary, setSavedSummary] = useState<VisitSummaryContent | null>(null);

  // Schedule editor state.
  const [affected, setAffected] = useState<StaffAppointment[]>([]);
  const scheduleForm = useForm<ScheduleFormValues>({
    resolver: zodResolver(scheduleFormSchema),
    defaultValues: { days: [] },
  });
  const watchedDays = useWatch({ control: scheduleForm.control, name: "days" });

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const applyData = useCallback(
    (data: Awaited<ReturnType<typeof fetchDoctorData>>) => {
      setQueue(data.queue);
      setPatients(data.patients);
      const byWeekday = new Map(data.schedule.map((d) => [d.weekday, d]));
      scheduleForm.reset({
        days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
          const day = byWeekday.get(weekday);
          return {
            weekday,
            enabled: Boolean(day?.start),
            start: day?.start ?? "09:00",
            end: day?.end ?? "11:30",
            slotMinutes: day?.slotMinutes ?? 30,
          };
        }),
      });
    },
    // scheduleForm.reset is stable for this load pattern.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const load = useCallback(async () => {
    try {
      applyData(await fetchDoctorData());
    } catch {
      setQueue((prev) => prev ?? { today: [], upcoming: [], history: [] });
      setPatients((prev) => prev ?? []);
      setError(t("errors.generic"));
    }
  }, [applyData, t]);

  /* Initial load: fetch inside the effect, set state only in callbacks. */
  useEffect(() => {
    let cancelled = false;
    fetchDoctorData()
      .then((data) => {
        if (!cancelled) applyData(data);
      })
      .catch(() => {
        if (!cancelled) {
          setQueue((prev) => prev ?? { today: [], upcoming: [], history: [] });
          setPatients((prev) => prev ?? []);
          setError(t("errors.generic"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [applyData, t]);

  async function previewSummary(id: string) {
    if (visitNotesFa.trim() === "" && visitNotesEn.trim() === "") return;
    setError(null);
    setPreviewBusy(true);
    try {
      const res = await fetch("/api/ai/summary/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appointmentId: id,
          notes: { fa: visitNotesFa, en: visitNotesEn },
          prescriptionItems: items
            .filter((item) => item.nameFa.trim() !== "" || item.nameEn.trim() !== "")
            .map((item) => ({ name: { fa: item.nameFa, en: item.nameEn } })),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const data = (await res.json()) as { summary: VisitSummaryContent };
      setPreview(data.summary);
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function complete(id: string, withPrescription: boolean) {
    setError(null);
    setNotice(null);
    setBusyId(id);
    try {
      const body = withPrescription
        ? {
            prescription: {
              items: items.map((item) => ({
                name: { fa: item.nameFa, en: item.nameEn },
                dosage: item.dosage,
                instructions: { fa: item.instructionsFa, en: item.instructionsEn },
              })),
              notes: { fa: notesFa, en: notesEn },
            },
          }
        : {};
      // Phase 9: raw visit notes travel with the completion; the server
      // generates the AI summary from them (never trusts a client one).
      const visitNotes =
        visitNotesFa.trim() !== "" || visitNotesEn.trim() !== ""
          ? { fa: visitNotesFa, en: visitNotesEn }
          : undefined;
      const res = await fetch(`/api/doctor/appointments/${id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(visitNotes ? { ...body, visitNotes } : body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const data = (await res.json()) as { aiSummary?: { content: VisitSummaryContent } | null };
      setSavedSummary(data.aiSummary?.content ?? null);
      setNotice(t("completeDone") + (data.aiSummary ? ` ${ta("summarySaved")}` : ""));
      setCompletingId(null);
      setItems([{ ...EMPTY_ITEM }]);
      setNotesFa("");
      setNotesEn("");
      setVisitNotesFa("");
      setVisitNotesEn("");
      setPreview(null);
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setBusyId(null);
    }
  }

  async function onScheduleSubmit(values: ScheduleFormValues) {
    setError(null);
    setNotice(null);
    setAffected([]);
    try {
      const res = await fetch("/api/doctor/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          days: values.days.map((d) => ({
            weekday: d.weekday,
            start: d.enabled ? d.start : null,
            end: d.enabled ? d.end : null,
            slotMinutes: d.slotMinutes,
          })),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      const data = (await res.json()) as { affectedBookings: StaffAppointment[] };
      setAffected(data.affectedBookings);
      setNotice(t("scheduleSaved"));
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    }
  }

  const statusBadge = (a: StaffAppointment) => {
    switch (a.status) {
      case "booked":
        return <Badge tone="primary">{t("statusBooked")}</Badge>;
      case "checked_in":
        return <Badge tone="accent">{t("statusCheckedIn")}</Badge>;
      case "completed":
        return <Badge tone="primary">{t("statusCompleted")}</Badge>;
      default:
        return <Badge tone="muted">{t("statusCancelled")}</Badge>;
    }
  };

  const renderAppointment = (a: StaffAppointment, actionable: boolean) => {
    const day = parseDateKey(a.date);
    return (
      <li key={a.id} className="rounded-2xl border border-border bg-background p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-extrabold">{a.patientName[loc]}</p>
            <p className="mt-1 text-sm font-semibold">
              {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : a.date} · {formatTime(a.time, loc)}
            </p>
            <p className="mt-0.5 text-sm text-muted">{a.visitType === "online" ? t("online") : t("inPerson")}</p>
          </div>
          {statusBadge(a)}
        </div>
        {actionable && completingId !== a.id && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busyId === a.id}
              onClick={() => {
                setCompletingId(a.id);
                setError(null);
                setNotice(null);
                setPreview(null);
                setSavedSummary(null);
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
              {t("completeVisit")}
            </Button>
            {a.visitType === "online" && (a.status === "booked" || a.status === "checked_in") && (
              <ButtonLink size="sm" href={`/visit/${a.id}`}>
                {tv("joinVisit")}
              </ButtonLink>
            )}
          </div>
        )}
        {completingId === a.id && (
          <div className="mt-4 rounded-2xl bg-surface-muted p-3.5">
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <Pill className="h-4 w-4 text-primary" />
              {t("prescriptionTitle")}
            </p>
            {items.map((item, i) => (
              <div key={i} className="mt-3 grid gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor={`rx-name-fa-${i}`}>{t("drugNameFa")}</FieldLabel>
                  <Input id={`rx-name-fa-${i}`} dir="rtl" value={item.nameFa} onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, nameFa: e.target.value } : x)))} />
                </div>
                <div>
                  <FieldLabel htmlFor={`rx-name-en-${i}`}>{t("drugNameEn")}</FieldLabel>
                  <Input id={`rx-name-en-${i}`} dir="ltr" value={item.nameEn} onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, nameEn: e.target.value } : x)))} />
                </div>
                <div>
                  <FieldLabel htmlFor={`rx-dosage-${i}`}>{t("dosage")}</FieldLabel>
                  <Input id={`rx-dosage-${i}`} dir="ltr" value={item.dosage} onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, dosage: e.target.value } : x)))} />
                </div>
                <div>
                  <FieldLabel htmlFor={`rx-ins-fa-${i}`}>{t("instructionsFa")}</FieldLabel>
                  <Input id={`rx-ins-fa-${i}`} dir="rtl" value={item.instructionsFa} onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, instructionsFa: e.target.value } : x)))} />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor={`rx-ins-en-${i}`}>{t("instructionsEn")}</FieldLabel>
                  <Input id={`rx-ins-en-${i}`} dir="ltr" value={item.instructionsEn} onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, instructionsEn: e.target.value } : x)))} />
                </div>
                {items.length > 1 && (
                  <div>
                    <Button size="sm" variant="ghost" onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" />
                      {t("removeItem")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="rx-notes-fa">{t("notesFa")}</FieldLabel>
                <Input id="rx-notes-fa" dir="rtl" value={notesFa} onChange={(e) => setNotesFa(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="rx-notes-en">{t("notesEn")}</FieldLabel>
                <Input id="rx-notes-en" dir="ltr" value={notesEn} onChange={(e) => setNotesEn(e.target.value)} />
              </div>
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
                <Sparkles className="h-4 w-4 text-primary" />
                {ta("summaryTitle")}
                <Badge tone="primary">{ta("demoBadge")}</Badge>
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="visit-notes-fa">{ta("visitNotesFa")}</FieldLabel>
                  <Textarea
                    id="visit-notes-fa"
                    dir="rtl"
                    value={visitNotesFa}
                    onChange={(e) => setVisitNotesFa(e.target.value)}
                    placeholder={ta("visitNotesPlaceholder")}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="visit-notes-en">{ta("visitNotesEn")}</FieldLabel>
                  <Textarea
                    id="visit-notes-en"
                    dir="ltr"
                    value={visitNotesEn}
                    onChange={(e) => setVisitNotesEn(e.target.value)}
                    placeholder={ta("visitNotesPlaceholder")}
                  />
                </div>
              </div>
              <div className="mt-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={previewBusy || (visitNotesFa.trim() === "" && visitNotesEn.trim() === "")}
                  onClick={() => void previewSummary(a.id)}
                >
                  <Sparkles className="h-4 w-4" />
                  {previewBusy ? ta("summaryGenerating") : ta("summaryGenerate")}
                </Button>
              </div>
              {preview && <AiVisitSummary content={preview} />}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setItems((prev) => [...prev, { ...EMPTY_ITEM }])}>
                <Plus className="h-4 w-4" />
                {t("addItem")}
              </Button>
              <Button size="sm" disabled={busyId === a.id} onClick={() => void complete(a.id, true)}>
                {t("submitComplete")}
              </Button>
              <Button size="sm" variant="ghost" disabled={busyId === a.id} onClick={() => void complete(a.id, false)}>
                {t("completeWithoutRx")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCompletingId(null)}>
                ✕
              </Button>
            </div>
          </div>
        )}
      </li>
    );
  };

  const section = (title: string, list: StaffAppointment[], actionable: boolean) => (
    <Card className="mt-5 p-6">
      <h2 className="text-lg font-black">{title}</h2>
      {list.length === 0 ? (
        <p className="mt-3 leading-7 text-muted">{t("queueEmpty")}</p>
      ) : (
        <ul className="mt-4 space-y-3">{list.map((a) => renderAppointment(a, actionable))}</ul>
      )}
    </Card>
  );

  return (
    <>
      {notice && <p className="mt-5 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{notice}</p>}
      {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {savedSummary && (
        <Card className="mt-5 p-6">
          <AiVisitSummary content={savedSummary} />
        </Card>
      )}

      {queue === null ? (
        <Card className="mt-5 p-6">
          <p className="text-sm text-muted">{t("loading")}</p>
        </Card>
      ) : (
        <>
          {section(t("todayQueue"), queue.today, true)}
          {section(t("upcomingQueue"), queue.upcoming, true)}
          {section(t("historyQueue"), queue.history, false)}
        </>
      )}

      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Users className="h-5 w-5 text-primary" />
          {t("myPatients")}
        </h2>
        {patients === null ? (
          <p className="mt-2 text-sm text-muted">{t("loading")}</p>
        ) : patients.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">{t("patientsEmpty")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border text-sm">
            {patients.map((p) => {
              const day = parseDateKey(p.lastVisitDateKey);
              return (
                <li key={p.patientId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="font-semibold">{p.name[loc]}</span>
                  <span className="text-muted">
                    {p.visits} {t("visits")} · {p.completedVisits} {t("completedVisits")} · {t("lastVisit")}:{" "}
                    {day ? formatDate(day, loc) : p.lastVisitDateKey}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Clock className="h-5 w-5 text-primary" />
          {t("scheduleTitle")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted">{t("scheduleIntro")}</p>
        {affected.length > 0 && (
          <div className="mt-4 rounded-2xl bg-accent-muted p-4">
            <p className="text-sm font-extrabold text-accent">{t("affectedTitle")}</p>
            <p className="mt-1 text-sm leading-6">{t("affectedIntro")}</p>
            <ul className="mt-2 space-y-1 text-sm font-semibold">
              {affected.map((a) => (
                <li key={a.id}>
                  {a.patientName[loc]} · {a.date} · {formatTime(a.time, loc)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <form className="mt-4 space-y-2" onSubmit={scheduleForm.handleSubmit(onScheduleSubmit)} noValidate>
          {DISPLAY_ORDER.map((weekday) => {
            const enabled = watchedDays?.[weekday]?.enabled ?? false;
            return (
              <div key={weekday} className="grid grid-cols-[110px_1fr] items-center gap-3 rounded-2xl border border-border bg-background px-3.5 py-2.5 sm:grid-cols-[130px_90px_1fr_1fr_1fr]">
                <span className="text-sm font-bold">{t(`weekdays.${weekday}`)}</span>
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" className="h-4 w-4 accent-primary" {...scheduleForm.register(`days.${weekday}.enabled`)} />
                  {enabled ? "" : t("dayOff")}
                </label>
                <Input type="time" dir="ltr" disabled={!enabled} {...scheduleForm.register(`days.${weekday}.start`)} aria-label={t("start")} />
                <Input type="time" dir="ltr" disabled={!enabled} {...scheduleForm.register(`days.${weekday}.end`)} aria-label={t("end")} />
                <Select disabled={!enabled} {...scheduleForm.register(`days.${weekday}.slotMinutes`, { valueAsNumber: true })} aria-label={t("slotMinutes")}>
                  {SLOT_MINUTE_CHOICES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
            );
          })}
          <div className="pt-2">
            <Button type="submit" disabled={scheduleForm.formState.isSubmitting}>
              <Save className="h-4 w-4" />
              {t("saveSchedule")}
            </Button>
          </div>
        </form>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
          <CalendarCheck className="h-3.5 w-3.5" />
          {t("scheduleIntro")}
        </p>
      </Card>
    </>
  );
}
