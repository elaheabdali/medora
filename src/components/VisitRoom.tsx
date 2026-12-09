"use client";

import { Mic, MicOff, PhoneOff, Send, Video as VideoIcon, VideoOff } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";
import { FieldLabel, Input } from "./ui/Field";

/**
 * Telehealth visit room (Phase 7).
 *
 * The video is SIMULATED and labelled as such everywhere it matters:
 * there is no WebRTC in this demo. What is real: the room state
 * machine and presence (server-side, SSE-delivered), the call timer,
 * the device check (a local getUserMedia preview that never leaves
 * the device and degrades gracefully), and the in-visit chat.
 *
 * Flow: waiting room (summary + device check + join) → live room
 * (remote/self tiles, timer, controls, chat) → end screen (summary;
 * for the doctor, the Phase 5 complete + prescription form, reused
 * via its existing API — ending the call never completes the visit
 * by itself).
 */

interface Localized {
  fa: string;
  en: string;
}

interface RoomAppointment {
  id: string;
  patientName: Localized;
  doctorName: Localized;
  specialty: Localized;
  clinicName: Localized;
  date: string;
  time: string;
  visitType: "in-person" | "online";
  status: string;
}

interface ChatMessage {
  id: string;
  senderId: string;
  senderRole: "patient" | "doctor";
  text: string;
  createdAt: number;
}

interface RoomView {
  status: "scheduled" | "waiting" | "live" | "ended";
  patientPresent: boolean;
  doctorPresent: boolean;
  liveAt?: number;
  endedAt?: number;
  durationMs?: number;
  messages: ChatMessage[];
}

interface RoomPayload {
  appointment: RoomAppointment;
  side: "patient" | "doctor";
  window: "before" | "open" | "closed";
  /** Why the room is closed, when it is (see lib/visit.ts). */
  closedReason?: "resolved" | "slot_ended" | null;
  room: RoomView;
}

interface Prescription {
  items: { name: Localized; dosage: string; instructions: Localized }[];
  notes: Localized;
}

interface Summary {
  durationMs: number | null;
  messages: ChatMessage[];
  prescription: Prescription | null;
  appointmentStatus: string;
}

const ERROR_KEYS = [
  "too_early",
  "wrong_state",
  "not_online",
  "not_owner",
  "forbidden",
  "not_found",
  "invalid_message",
  "unauthorized",
] as const;

interface RxItemState {
  nameFa: string;
  nameEn: string;
  dosage: string;
  instructionsFa: string;
  instructionsEn: string;
}

const EMPTY_ITEM: RxItemState = { nameFa: "", nameEn: "", dosage: "", instructionsFa: "", instructionsEn: "" };

function initials(name: string): string {
  return name
    .replace(/^Dr\.\s*/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase();
}

export function VisitRoom({ appointmentId }: { appointmentId: string }) {
  const t = useTranslations("Visit");
  const ts = useTranslations("Staff");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [payload, setPayload] = useState<RoomPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Device check + local media state.
  const [device, setDevice] = useState<"idle" | "ready" | "denied">("idle");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const streamRef = useRef<MediaStream | null>(null);
  // Callback ref: the preview <video> mounts in two different layouts
  // (waiting room, then the in-call self tile) — attach the stream on
  // whichever mount is current.
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    if (el && streamRef.current) el.srcObject = streamRef.current;
  }, []);

  // Chat composer.
  const [draft, setDraft] = useState("");

  // End screen.
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rxItems, setRxItems] = useState<RxItemState[]>([{ ...EMPTY_ITEM }]);
  const [rxNotesFa, setRxNotesFa] = useState("");
  const [rxNotesEn, setRxNotesEn] = useState("");
  const [completing, setCompleting] = useState(false);
  const [completedNow, setCompletedNow] = useState(false);

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const applyRoom = useCallback((room: RoomView) => {
    setPayload((prev) => (prev ? { ...prev, room } : prev));
  }, []);

  /* Initial load + live stream. The stream is a hint; the GET is truth. */
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/visits/${appointmentId}`)
      .then(async (res) => {
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error ?? "generic");
        }
        return (await res.json()) as RoomPayload;
      })
      .then((data) => {
        if (!cancelled) setPayload(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setLoadError(err.message);
      });

    const source = new EventSource(`/api/visits/${appointmentId}/stream`);
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data as string) as
          | ({ type: "init" } & RoomPayload)
          | { type: "room"; room: RoomView }
          | { type: "message"; room: RoomView };
        if (data.type === "init") setPayload(data);
        else applyRoom(data.room);
      } catch {
        // Malformed frame: the persisted state stays authoritative.
      }
    };
    return () => {
      cancelled = true;
      source.close();
    };
  }, [appointmentId, applyRoom]);

  /* Call timer. */
  const roomState = payload?.room;
  const isLive = roomState?.status === "live";
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isLive]);

  /* Stop local media tracks when the component unmounts. */
  useEffect(() => {
    const streamAtMount = streamRef;
    return () => {
      streamAtMount.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const fetchSummary = useCallback(async () => {
    try {
      const res = await fetch(`/api/visits/${appointmentId}/summary`);
      if (!res.ok) return;
      const data = (await res.json()) as Summary;
      setSummary(data);
      if (data.appointmentStatus === "completed") setCompletedNow(true);
    } catch {
      // The summary refetch is best-effort; the room state stays visible.
    }
  }, [appointmentId]);

  /* Once the room has ended, load the summary (and, for the patient,
     poll a few times so the prescription appears when the doctor
     writes it from their end screen). State is set only inside .then
     callbacks — the pattern the other live components use. */
  const ended = roomState?.status === "ended";
  const mySide = payload?.side;
  useEffect(() => {
    if (!ended) return;
    let cancelled = false;
    const pull = () => {
      fetch(`/api/visits/${appointmentId}/summary`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: Summary | null) => {
          if (cancelled || !data) return;
          setSummary(data);
          if (data.appointmentStatus === "completed") setCompletedNow(true);
        })
        .catch(() => {
          // Best-effort: the room state above stays visible.
        });
    };
    pull();
    if (mySide !== "patient") return () => {
      cancelled = true;
    };
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      if (count > 12) {
        clearInterval(timer);
        return;
      }
      pull();
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ended, appointmentId, mySide]);

  async function startDeviceCheck() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      setDevice("ready");
    } catch {
      // Denied or unavailable: the room still works (simulated call +
      // chat) — this fallback is a designed state, never a crash.
      setDevice("denied");
    }
  }

  function toggleMic() {
    setMicOn((on) => {
      streamRef.current?.getAudioTracks().forEach((track) => (track.enabled = !on));
      return !on;
    });
  }

  function toggleCam() {
    setCamOn((on) => {
      streamRef.current?.getVideoTracks().forEach((track) => (track.enabled = !on));
      return !on;
    });
  }

  async function post(path: string, body?: unknown): Promise<boolean> {
    setActionError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/visits/${appointmentId}/${path}`, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json().catch(() => null)) as (RoomPayload & { error?: string }) | null;
      if (!res.ok) throw new Error(data?.error ?? "generic");
      if (data && "room" in data) setPayload(data);
      return true;
    } catch (err) {
      setActionError(errorMessage(err instanceof Error ? err.message : undefined));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    const res = await fetch(`/api/visits/${appointmentId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setActionError(errorMessage(data?.error));
      setDraft(text);
      return;
    }
    const data = (await res.json()) as { message: ChatMessage };
    // Merge locally too (the SSE echo will dedupe by replacing state).
    setPayload((prev) => {
      if (!prev) return prev;
      if (prev.room.messages.some((m) => m.id === data.message.id)) return prev;
      return { ...prev, room: { ...prev.room, messages: [...prev.room.messages, data.message] } };
    });
  }

  async function complete(withRx: boolean) {
    setCompleting(true);
    setActionError(null);
    try {
      const prescription = withRx
        ? {
            items: rxItems.map((item) => ({
              name: { fa: item.nameFa, en: item.nameEn },
              dosage: item.dosage,
              instructions: { fa: item.instructionsFa, en: item.instructionsEn },
            })),
            notes: { fa: rxNotesFa, en: rxNotesEn },
          }
        : undefined;
      const res = await fetch(`/api/doctor/appointments/${appointmentId}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prescription ? { prescription } : {}),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setCompletedNow(true);
      void fetchSummary();
    } catch (err) {
      setActionError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setCompleting(false);
    }
  }

  if (loadError) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-black">{t("title")}</h1>
        <p className="mt-3 text-sm text-danger">{errorMessage(loadError)}</p>
        <div className="mt-4">
          <Link href="/panel/patient" className="text-sm font-bold text-primary">
            {t("backToPanel")}
          </Link>
        </div>
      </Card>
    );
  }

  if (!payload) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted">…</p>
      </Card>
    );
  }

  const { appointment, side } = payload;
  const room: RoomView = payload.room;
  const day = parseDateKey(appointment.date);
  const otherName = side === "patient" ? appointment.doctorName[loc] : appointment.patientName[loc];
  const otherPresent = side === "patient" ? room.doctorPresent : room.patientPresent;
  const iAmPresent = side === "patient" ? room.patientPresent : room.doctorPresent;
  const elapsedMs = room.liveAt ? (room.endedAt ?? nowTick) - room.liveAt : 0;
  const elapsedTotalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const timerText = `${String(Math.floor(elapsedTotalSeconds / 60)).padStart(2, "0")}:${String(elapsedTotalSeconds % 60).padStart(2, "0")}`;
  const chatOpen = room.status === "waiting" || room.status === "live";

  const summaryBlock = summary && (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-2">
        <Badge tone="primary">
          {t("duration")}:{" "}
          {summary.durationMs !== null
            ? t("minutesSeconds", {
                minutes: Math.floor(summary.durationMs / 60000),
                seconds: Math.floor((summary.durationMs % 60000) / 1000),
              })
            : "—"}
        </Badge>
        <Badge tone="muted">
          {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : appointment.date} · {formatTime(appointment.time, loc)}
        </Badge>
      </div>
      <div>
        <h3 className="text-sm font-extrabold">{t("chatTitle")}</h3>
        {summary.messages.length === 0 ? (
          <p className="mt-1 text-sm text-muted">{t("chatEmpty")}</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {summary.messages.map((m) => (
              <li key={m.id} className="rounded-xl bg-surface-muted px-3 py-2 text-sm">
                <span className="font-bold">{m.senderRole === side ? t("you") : otherName}: </span>
                {m.text}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="text-sm font-extrabold">{t("prescriptionTitle")}</h3>
        {summary.prescription ? (
          <ul className="mt-2 space-y-1.5">
            {summary.prescription.items.map((item, i) => (
              <li key={i} className="rounded-xl bg-surface-muted px-3 py-2 text-sm">
                <span className="font-bold">{item.name[loc]}</span> · {item.dosage} — {item.instructions[loc]}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted">{t("noPrescription")}</p>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">{t("title")}</h1>
            <p className="mt-1.5 font-semibold">
              {side === "patient" ? t("withDoctor", { name: appointment.doctorName[loc] }) : t("withPatient", { name: appointment.patientName[loc] })}
            </p>
            <p className="mt-0.5 text-sm text-muted">
              {appointment.specialty[loc]} · {appointment.clinicName[loc]} ·{" "}
              {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : appointment.date} · {formatTime(appointment.time, loc)}
            </p>
          </div>
          <Badge tone="accent">{t("simulatedBadge")}</Badge>
        </div>
        <p className="mt-3 text-sm leading-6 text-muted">{t("simulatedNote")}</p>
        {actionError && <p className="mt-3 text-sm text-danger">{actionError}</p>}
      </Card>

      {payload.window === "before" && room.status !== "ended" && (
        <Card className="p-6">
          <h2 className="text-lg font-black">{t("notYetTitle")}</h2>
          <p className="mt-2 leading-7 text-muted">{t("notYetBody")}</p>
        </Card>
      )}

      {payload.window === "closed" && room.status !== "ended" && (
        <Card className="p-6">
          <h2 className="text-lg font-black">{t("closedTitle")}</h2>
          {/* A closed room is not always a resolved appointment: when
              only the slot has ended, say so — the appointment is
              still booked, not completed or cancelled. */}
          <p className="mt-2 leading-7 text-muted">
            {payload.closedReason === "slot_ended" ? t("slotEndedBody") : t("closedBody")}
          </p>
          {summaryBlock}
        </Card>
      )}

      {room.status === "ended" && (
        <Card className="p-6">
          <h2 className="text-lg font-black">{t("endedTitle")}</h2>
          <p className="mt-2 leading-7 text-muted">{t("endedBody")}</p>
          {summaryBlock}
          {side === "doctor" && !completedNow && summary?.appointmentStatus !== "completed" && (
            <div className="mt-5 rounded-2xl bg-surface-muted p-4">
              <h3 className="text-sm font-extrabold">{t("completeTitle")}</h3>
              <p className="mt-1 text-sm leading-6 text-muted">{t("completeBody")}</p>
              {rxItems.map((item, i) => (
                <div key={i} className="mt-3 grid gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor={`v-rx-name-fa-${i}`}>{ts("drugNameFa")}</FieldLabel>
                    <Input id={`v-rx-name-fa-${i}`} dir="rtl" value={item.nameFa} onChange={(e) => setRxItems((prev) => prev.map((x, j) => (j === i ? { ...x, nameFa: e.target.value } : x)))} />
                  </div>
                  <div>
                    <FieldLabel htmlFor={`v-rx-name-en-${i}`}>{ts("drugNameEn")}</FieldLabel>
                    <Input id={`v-rx-name-en-${i}`} dir="ltr" value={item.nameEn} onChange={(e) => setRxItems((prev) => prev.map((x, j) => (j === i ? { ...x, nameEn: e.target.value } : x)))} />
                  </div>
                  <div>
                    <FieldLabel htmlFor={`v-rx-dosage-${i}`}>{ts("dosage")}</FieldLabel>
                    <Input id={`v-rx-dosage-${i}`} dir="ltr" value={item.dosage} onChange={(e) => setRxItems((prev) => prev.map((x, j) => (j === i ? { ...x, dosage: e.target.value } : x)))} />
                  </div>
                  <div>
                    <FieldLabel htmlFor={`v-rx-ins-fa-${i}`}>{ts("instructionsFa")}</FieldLabel>
                    <Input id={`v-rx-ins-fa-${i}`} dir="rtl" value={item.instructionsFa} onChange={(e) => setRxItems((prev) => prev.map((x, j) => (j === i ? { ...x, instructionsFa: e.target.value } : x)))} />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel htmlFor={`v-rx-ins-en-${i}`}>{ts("instructionsEn")}</FieldLabel>
                    <Input id={`v-rx-ins-en-${i}`} dir="ltr" value={item.instructionsEn} onChange={(e) => setRxItems((prev) => prev.map((x, j) => (j === i ? { ...x, instructionsEn: e.target.value } : x)))} />
                  </div>
                </div>
              ))}
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="v-rx-notes-fa">{ts("notesFa")}</FieldLabel>
                  <Input id="v-rx-notes-fa" dir="rtl" value={rxNotesFa} onChange={(e) => setRxNotesFa(e.target.value)} />
                </div>
                <div>
                  <FieldLabel htmlFor="v-rx-notes-en">{ts("notesEn")}</FieldLabel>
                  <Input id="v-rx-notes-en" dir="ltr" value={rxNotesEn} onChange={(e) => setRxNotesEn(e.target.value)} />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setRxItems((prev) => [...prev, { ...EMPTY_ITEM }])}>
                  {ts("addItem")}
                </Button>
                <Button size="sm" disabled={completing} onClick={() => void complete(true)}>
                  {ts("submitComplete")}
                </Button>
                <Button size="sm" variant="ghost" disabled={completing} onClick={() => void complete(false)}>
                  {ts("completeWithoutRx")}
                </Button>
              </div>
            </div>
          )}
          {(completedNow || summary?.appointmentStatus === "completed") && (
            <p className="mt-4 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{t("completedNote")}</p>
          )}
        </Card>
      )}

      {room.status !== "ended" && payload.window === "open" && !iAmPresent && (
        <Card className="p-6">
          <h2 className="text-lg font-black">{t("waitingTitle")}</h2>
          <p className="mt-2 leading-7 text-muted">{t("waitingBody")}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-[240px_1fr] sm:items-start">
            <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-surface-muted">
              {device === "ready" && camOn ? (
                <video ref={attachVideo} autoPlay playsInline muted className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-3xl font-black text-muted">
                  {initials(side === "patient" ? appointment.patientName.en : appointment.doctorName.en)}
                </div>
              )}
              <span className="absolute bottom-2 start-2 rounded-lg bg-black/55 px-2 py-0.5 text-xs font-bold text-white">{t("you")}</span>
            </div>
            <div>
              <h3 className="text-sm font-extrabold">{t("deviceCheck")}</h3>
              <p className="mt-1 text-sm leading-6 text-muted">
                {device === "ready" ? t("deviceReady") : device === "denied" ? t("deviceDenied") : t("deviceIdle")}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {device === "idle" && (
                  <Button size="sm" variant="outline" onClick={() => void startDeviceCheck()}>
                    <VideoIcon className="h-4 w-4" />
                    {t("startCheck")}
                  </Button>
                )}
                <Button size="sm" disabled={busy} onClick={() => void post("join")}>
                  {busy ? t("joining") : t("join")}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {room.status !== "ended" && payload.window === "open" && iAmPresent && (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <Card className="p-4 sm:p-6">
            <div className="relative overflow-hidden rounded-2xl bg-surface-muted">
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 p-6 text-center">
                <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary text-2xl font-black text-primary-foreground">
                  {initials(otherName)}
                </div>
                <p className="font-extrabold">{otherName}</p>
                <Badge tone={otherPresent ? "primary" : "muted"}>
                  {room.status === "live" ? t("liveNow") : t("waitingForOther")}
                </Badge>
                {room.status === "live" && (
                  <p className="text-sm font-bold tabular-nums" dir="ltr">
                    {timerText}
                  </p>
                )}
              </div>
              <div className="absolute bottom-3 end-3 h-24 w-32 overflow-hidden rounded-xl border border-border bg-background shadow sm:h-28 sm:w-40">
                {device === "ready" && camOn ? (
                  <video ref={attachVideo} autoPlay playsInline muted className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-lg font-black text-muted">
                    {initials(side === "patient" ? appointment.patientName.en : appointment.doctorName.en)}
                  </div>
                )}
                <span className="absolute bottom-1 start-1 rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-bold text-white">{t("you")}</span>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" variant="outline" onClick={toggleMic} aria-label={micOn ? t("mute") : t("unmute")}>
                {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                {micOn ? t("mute") : t("unmute")}
              </Button>
              <Button size="sm" variant="outline" onClick={toggleCam} aria-label={camOn ? t("cameraOn") : t("cameraOff")}>
                {camOn ? <VideoIcon className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                {camOn ? t("cameraOn") : t("cameraOff")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void post("leave")}>
                {t("leave")}
              </Button>
              {side === "doctor" && (
                <Button size="sm" disabled={busy || room.status !== "live"} onClick={() => void post("end")}>
                  <PhoneOff className="h-4 w-4" />
                  {t("endVisit")}
                </Button>
              )}
            </div>
          </Card>

          <Card className="flex flex-col p-4 sm:p-5">
            <h2 className="text-base font-black">{t("chatTitle")}</h2>
            <ul className="mt-3 flex-1 space-y-1.5 overflow-y-auto">
              {room.messages.length === 0 ? (
                <li className="text-sm text-muted">{t("chatEmpty")}</li>
              ) : (
                room.messages.map((m) => (
                  <li
                    key={m.id}
                    className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm leading-6 ${
                      m.senderRole === side ? "ms-auto bg-primary text-primary-foreground" : "bg-surface-muted"
                    }`}
                  >
                    {m.text}
                  </li>
                ))
              )}
            </ul>
            {chatOpen ? (
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
              >
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={t("chatPlaceholder")}
                  maxLength={1000}
                  aria-label={t("chatTitle")}
                />
                <Button size="sm" type="submit" disabled={!draft.trim()}>
                  <Send className="h-4 w-4 rtl:-scale-x-100" />
                  {t("chatSend")}
                </Button>
              </form>
            ) : (
              <p className="mt-3 text-sm text-muted">{t("chatClosed")}</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
