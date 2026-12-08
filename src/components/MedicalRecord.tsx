"use client";

import { FileText, Pill, Trash2, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import type { VisitSummaryContent } from "@/lib/ai";
import { AiVisitSummary } from "./AiVisitSummary";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";
import { FieldLabel, Input, Select } from "./ui/Field";

/**
 * Medical record (Phase 4): visit history from the real booking store
 * (GET /api/patient/record), each past visit with its prescription and
 * attached documents, plus the patient's document manager — upload
 * (JPG/PNG/WebP/PDF ≤ 2 MB, validated again on the server), list and
 * delete. Uploads travel as data URLs, the demo storage of this phase.
 */

interface DocumentMeta {
  id: string;
  appointmentId?: string;
  kind: "lab" | "imaging" | "other";
  name: string;
  mime: string;
  size: number;
  uploadedAt: number;
}

interface PrescriptionItem {
  name: { fa: string; en: string };
  dosage: string;
  instructions: { fa: string; en: string };
}

interface VisitRecord {
  appointment: {
    id: string;
    date: string;
    time: string;
    visitType: "in-person" | "online";
    status: "booked" | "cancelled" | "completed";
    doctorName: { fa: string; en: string };
    specialty: { fa: string; en: string };
    clinicName: { fa: string; en: string };
  };
  prescription: { items: PrescriptionItem[]; notes: { fa: string; en: string } } | null;
  /** Phase 9: the AI visit summary, stored next to the prescription. */
  aiSummary: { content: VisitSummaryContent; provider: string } | null;
  documents: DocumentMeta[];
}

const ERROR_KEYS = [
  "unsupported_type",
  "file_too_large",
  "empty_file",
  "size_mismatch",
  "data_url_mismatch",
  "not_owner",
  "not_found",
  "invalid_input",
  "unauthorized",
  "forbidden",
] as const;

export function MedicalRecord() {
  const t = useTranslations("Patient");
  const tb = useTranslations("Booking");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [visits, setVisits] = useState<VisitRecord[] | null>(null);
  const [documents, setDocuments] = useState<DocumentMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [kind, setKind] = useState<"lab" | "imaging" | "other">("lab");
  const [visitId, setVisitId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const load = useCallback(async () => {
    try {
      const [recordRes, docsRes] = await Promise.all([fetch("/api/patient/record"), fetch("/api/patient/documents")]);
      if (!recordRes.ok || !docsRes.ok) throw new Error("generic");
      const record = (await recordRes.json()) as { visits: VisitRecord[] };
      const docs = (await docsRes.json()) as { documents: DocumentMeta[] };
      setVisits(record.visits);
      setDocuments(docs.documents);
    } catch {
      setVisits((prev) => prev ?? []);
      setDocuments((prev) => prev ?? []);
      setError(t("errors.generic"));
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("/api/patient/record"), fetch("/api/patient/documents")])
      .then(async ([recordRes, docsRes]) => {
        if (!recordRes.ok || !docsRes.ok) throw new Error("generic");
        const record = (await recordRes.json()) as { visits: VisitRecord[] };
        const docs = (await docsRes.json()) as { documents: DocumentMeta[] };
        if (!cancelled) {
          setVisits(record.visits);
          setDocuments(docs.documents);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVisits([]);
          setDocuments([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError(t("errors.file_required"));
      return;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("generic"));
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/patient/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          name: file.name,
          mime: file.type,
          size: file.size,
          dataUrl,
          ...(visitId ? { appointmentId: visitId } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setNotice(t("uploaded"));
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function remove(doc: DocumentMeta) {
    setError(null);
    setNotice(null);
    setDocuments((prev) => prev?.filter((d) => d.id !== doc.id) ?? prev);
    try {
      const res = await fetch(`/api/patient/documents/${doc.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setNotice(t("deleted"));
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      void load();
    }
  }

  const kindLabel = (k: DocumentMeta["kind"]) => (k === "lab" ? t("kindLab") : k === "imaging" ? t("kindImaging") : t("kindOther"));

  return (
    <>
      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <FileText className="h-5 w-5 text-primary" />
          {t("historyTitle")}
        </h2>
        {visits === null ? (
          <p className="mt-2 text-sm text-muted">{t("loading")}</p>
        ) : visits.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">{t("historyEmpty")}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {visits.map((visit) => {
              const a = visit.appointment;
              const day = parseDateKey(a.date);
              return (
                <li key={a.id} className="rounded-2xl border border-border bg-background p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-extrabold">{a.doctorName[loc]}</p>
                      <p className="mt-0.5 text-sm text-muted">
                        {a.specialty[loc]} · {a.clinicName[loc]}
                      </p>
                      <p className="mt-1.5 text-sm font-semibold">
                        {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : a.date} · {formatTime(a.time, loc)}
                      </p>
                    </div>
                    <Badge tone={a.status === "completed" ? "primary" : "muted"}>
                      {a.status === "completed" ? t("statusCompleted") : tb("statusCancelled")}
                    </Badge>
                  </div>

                  {visit.prescription ? (
                    <div className="mt-4 rounded-2xl bg-surface-muted p-3.5">
                      <p className="flex items-center gap-2 text-sm font-extrabold">
                        <Pill className="h-4 w-4 text-primary" />
                        {t("prescription")}
                      </p>
                      <ul className="mt-2 space-y-2">
                        {visit.prescription.items.map((item, i) => (
                          <li key={i} className="text-sm leading-6">
                            <span className="font-bold">{item.name[loc]}</span> · {item.dosage} — {item.instructions[loc]}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-sm leading-6 text-muted">
                        <span className="font-bold text-foreground">{t("prescriptionNotes")}:</span> {visit.prescription.notes[loc]}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-muted">{t("noPrescription")}</p>
                  )}

                  {visit.aiSummary && <AiVisitSummary content={visit.aiSummary.content} />}

                  {visit.documents.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-bold text-muted">{t("visitDocuments")}</p>
                      <ul className="mt-1.5 space-y-1">
                        {visit.documents.map((doc) => (
                          <li key={doc.id} className="text-sm font-semibold">
                            {doc.name} <span className="text-muted">({kindLabel(doc.kind)})</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="mt-5 p-6">
        <h2 className="text-lg font-black">{t("documentsTitle")}</h2>
        {notice && <p className="mt-3 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{notice}</p>}
        {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
        {documents === null ? (
          <p className="mt-2 text-sm text-muted">{t("loading")}</p>
        ) : documents.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">{t("documentsEmpty")}</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {documents.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-background px-4 py-3">
                <div>
                  <p className="text-sm font-bold">{doc.name}</p>
                  <p className="text-xs text-muted">
                    {kindLabel(doc.kind)} · {Math.max(1, Math.round(doc.size / 1024))} KB
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => void remove(doc)}>
                  <Trash2 className="h-4 w-4" />
                  {t("delete")}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 border-t border-border pt-4">
          <p className="text-sm font-extrabold">{t("uploadTitle")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="doc-kind">{t("docKind")}</FieldLabel>
              <Select id="doc-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="lab">{t("kindLab")}</option>
                <option value="imaging">{t("kindImaging")}</option>
                <option value="other">{t("kindOther")}</option>
              </Select>
            </div>
            <div>
              <FieldLabel htmlFor="doc-visit">{t("docVisit")}</FieldLabel>
              <Select id="doc-visit" value={visitId} onChange={(e) => setVisitId(e.target.value)}>
                <option value="">{t("docNoVisit")}</option>
                {(visits ?? []).map((visit) => (
                  <option key={visit.appointment.id} value={visit.appointment.id}>
                    {visit.appointment.doctorName[loc]} — {visit.appointment.date}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="mt-3">
            <FieldLabel htmlFor="doc-file">{t("docFile")}</FieldLabel>
            <Input id="doc-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" ref={fileRef} />
          </div>
          <Button className="mt-4" disabled={busy} onClick={() => void upload()}>
            <Upload className="h-4 w-4" />
            {busy ? t("uploading") : t("upload")}
          </Button>
        </div>
      </Card>
    </>
  );
}
