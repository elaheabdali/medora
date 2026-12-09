"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ClipboardCheck, Plus, Save, Settings, Stethoscope } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { formatDate, formatTime, formatWeekday, parseDateKey } from "@/lib/dates";
import { INSURANCES, SPECIALTIES } from "@/lib/seed";
import { ClinicAnalytics } from "./ClinicAnalytics";
import { SubscriptionSection } from "./SubscriptionSection";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";
import { FieldLabel, Input, Select } from "./ui/Field";

/**
 * Clinic panel (Phase 5): today's reception queue with check-in, doctor
 * management (add / deactivate / reactivate) and clinic settings. All
 * data comes from the clinic APIs, which scope everything to the
 * secretary's own clinic from the session — this component never sends
 * a clinic id.
 */

interface StaffAppointment {
  id: string;
  patientName: { fa: string; en: string };
  doctorName: { fa: string; en: string };
  date: string;
  time: string;
  visitType: "in-person" | "online";
  status: "booked" | "checked_in" | "cancelled" | "completed";
}

interface ClinicDoctor {
  id: string;
  name: { fa: string; en: string };
  specialtyId: string;
  feeToman: number;
  experienceYears: number;
  active: boolean;
}

const ERROR_KEYS = [
  "invalid_input",
  "not_found",
  "not_owner",
  "forbidden",
  "tenant_access_denied",
  "already_cancelled",
  "already_checked_in",
  "already_completed",
  "plan_doctor_cap",
  "subscription_inactive",
  "unauthorized",
] as const;

interface ClinicSettingsData {
  name: { fa: string; en: string };
  address: { fa: string; en: string };
  phone: string;
  insurances: string[];
}

/** One round-trip for everything the clinic panel renders. */
async function fetchClinicData(): Promise<{
  queue: StaffAppointment[];
  doctors: ClinicDoctor[];
  clinic: ClinicSettingsData;
}> {
  const [queueRes, doctorsRes, settingsRes] = await Promise.all([
    fetch("/api/clinic/queue"),
    fetch("/api/clinic/doctors"),
    fetch("/api/clinic/settings"),
  ]);
  if (!queueRes.ok || !doctorsRes.ok || !settingsRes.ok) throw new Error("generic");
  const queueData = (await queueRes.json()) as { appointments: StaffAppointment[] };
  const doctorsData = (await doctorsRes.json()) as { doctors: ClinicDoctor[] };
  const settingsData = (await settingsRes.json()) as { clinic: ClinicSettingsData };
  return { queue: queueData.appointments, doctors: doctorsData.doctors, clinic: settingsData.clinic };
}

/* ---------------- forms ---------------- */

const addDoctorSchema = z.object({
  nameFa: z.string().min(1),
  nameEn: z.string().min(1),
  specialtyId: z.string().min(1),
  feeToman: z.number().int().positive(),
  experienceYears: z.number().int().min(0).max(60),
  inPerson: z.boolean(),
  online: z.boolean(),
});

type AddDoctorValues = z.infer<typeof addDoctorSchema>;

const settingsSchema = z.object({
  nameFa: z.string().min(1),
  nameEn: z.string().min(1),
  addressFa: z.string().min(1),
  addressEn: z.string().min(1),
  phone: z.string().min(7),
});

type SettingsValues = z.infer<typeof settingsSchema>;

export function ClinicPanel() {
  const t = useTranslations("Staff");
  const locale = useLocale();
  const loc = locale as "fa" | "en";

  const [queue, setQueue] = useState<StaffAppointment[] | null>(null);
  const [doctors, setDoctors] = useState<ClinicDoctor[] | null>(null);
  const [insuranceIds, setInsuranceIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const addForm = useForm<AddDoctorValues>({
    resolver: zodResolver(addDoctorSchema),
    defaultValues: { nameFa: "", nameEn: "", specialtyId: "internal", feeToman: 200000, experienceYears: 1, inPerson: true, online: false },
  });

  const settingsForm = useForm<SettingsValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: { nameFa: "", nameEn: "", addressFa: "", addressEn: "", phone: "" },
  });

  const errorMessage = useCallback(
    (code: string | undefined) => {
      const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
      return t(`errors.${key}`);
    },
    [t],
  );

  const applyData = useCallback(
    (data: Awaited<ReturnType<typeof fetchClinicData>>) => {
      setQueue(data.queue);
      setDoctors(data.doctors);
      settingsForm.reset({
        nameFa: data.clinic.name.fa,
        nameEn: data.clinic.name.en,
        addressFa: data.clinic.address.fa,
        addressEn: data.clinic.address.en,
        phone: data.clinic.phone,
      });
      setInsuranceIds(data.clinic.insurances);
    },
    // settingsForm.reset is stable for this load pattern.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const load = useCallback(async () => {
    try {
      applyData(await fetchClinicData());
    } catch {
      setQueue((prev) => prev ?? []);
      setDoctors((prev) => prev ?? []);
      setError(t("errors.generic"));
    }
  }, [applyData, t]);

  /* Initial load: fetch inside the effect, set state only in callbacks. */
  useEffect(() => {
    let cancelled = false;
    fetchClinicData()
      .then((data) => {
        if (!cancelled) applyData(data);
      })
      .catch(() => {
        if (!cancelled) {
          setQueue((prev) => prev ?? []);
          setDoctors((prev) => prev ?? []);
          setError(t("errors.generic"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [applyData, t]);

  async function checkIn(a: StaffAppointment) {
    setError(null);
    setNotice(null);
    setBusyId(a.id);
    setQueue((prev) => prev?.map((x) => (x.id === a.id ? { ...x, status: "checked_in" as const } : x)) ?? prev);
    try {
      const res = await fetch(`/api/clinic/appointments/${a.id}/check-in`, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setNotice(t("checkedInDone"));
    } catch (err) {
      setQueue((prev) => prev?.map((x) => (x.id === a.id ? { ...x, status: "booked" as const } : x)) ?? prev);
      setError(errorMessage(err instanceof Error ? err.message : undefined));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function setActive(doctor: ClinicDoctor, active: boolean) {
    setError(null);
    setNotice(null);
    setBusyId(doctor.id);
    try {
      const res = await fetch(`/api/clinic/doctors/${doctor.id}/activation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    } finally {
      setBusyId(null);
    }
  }

  async function onAddDoctor(values: AddDoctorValues) {
    setError(null);
    setNotice(null);
    const visitTypes = [
      ...(values.inPerson ? ["in-person" as const] : []),
      ...(values.online ? ["online" as const] : []),
    ];
    if (visitTypes.length === 0) {
      setError(t("errors.invalid_input"));
      return;
    }
    try {
      const res = await fetch("/api/clinic/doctors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: { fa: values.nameFa, en: values.nameEn },
          specialtyId: values.specialtyId,
          feeToman: values.feeToman,
          experienceYears: values.experienceYears,
          visitTypes,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      addForm.reset();
      setNotice(t("doctorAdded"));
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    }
  }

  async function onSettings(values: SettingsValues) {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/clinic/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: { fa: values.nameFa, en: values.nameEn },
          address: { fa: values.addressFa, en: values.addressEn },
          phone: values.phone,
          insurances: insuranceIds,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setNotice(t("settingsSaved"));
      await load();
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    }
  }

  const toggleInsurance = (id: string) =>
    setInsuranceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const specialtyName = (id: string) => SPECIALTIES.find((s) => s.id === id)?.name[loc] ?? id;

  return (
    <>
      {notice && <p className="mt-5 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{notice}</p>}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      {/* Phase 10: real clinic numbers (ledger revenue, fill rate,
          popular doctors, weekly trend) at the top of the panel. */}
      <ClinicAnalytics />

      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <ClipboardCheck className="h-5 w-5 text-primary" />
          {t("receptionTitle")}
        </h2>
        {queue === null ? (
          <p className="mt-2 text-sm text-muted">{t("loading")}</p>
        ) : queue.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">{t("receptionEmpty")}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {queue.map((a) => {
              const day = parseDateKey(a.date);
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                  <div>
                    <p className="font-extrabold">{a.patientName[loc]}</p>
                    <p className="mt-0.5 text-sm text-muted">
                      {a.doctorName[loc]} · {a.visitType === "online" ? t("online") : t("inPerson")}
                    </p>
                    <p className="mt-1 text-sm font-semibold">
                      {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : a.date} · {formatTime(a.time, loc)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={a.status === "checked_in" ? "accent" : a.status === "completed" ? "primary" : a.status === "cancelled" ? "muted" : "primary"}>
                      {a.status === "checked_in"
                        ? t("statusCheckedIn")
                        : a.status === "completed"
                          ? t("statusCompleted")
                          : a.status === "cancelled"
                            ? t("statusCancelled")
                            : t("statusBooked")}
                    </Badge>
                    {a.status === "booked" && (
                      <Button size="sm" disabled={busyId === a.id} onClick={() => void checkIn(a)}>
                        {t("checkIn")}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Stethoscope className="h-5 w-5 text-primary" />
          {t("manageDoctors")}
        </h2>
        {doctors === null ? (
          <p className="mt-2 text-sm text-muted">{t("loading")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border text-sm">
            {doctors.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-semibold">{d.name[loc]}</span>{" "}
                  <span className="text-muted">· {specialtyName(d.specialtyId)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={d.active ? "primary" : "muted"}>{d.active ? t("active") : t("inactive")}</Badge>
                  <Button size="sm" variant="outline" disabled={busyId === d.id} onClick={() => void setActive(d, !d.active)}>
                    {d.active ? t("deactivate") : t("reactivate")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <form className="mt-5 border-t border-border pt-4" onSubmit={addForm.handleSubmit(onAddDoctor)} noValidate>
          <p className="text-sm font-extrabold">{t("addDoctor")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="ad-name-fa">{t("doctorNameFa")}</FieldLabel>
              <Input id="ad-name-fa" dir="rtl" {...addForm.register("nameFa")} />
            </div>
            <div>
              <FieldLabel htmlFor="ad-name-en">{t("doctorNameEn")}</FieldLabel>
              <Input id="ad-name-en" dir="ltr" {...addForm.register("nameEn")} />
            </div>
            <div>
              <FieldLabel htmlFor="ad-specialty">{t("specialty")}</FieldLabel>
              <Select id="ad-specialty" {...addForm.register("specialtyId")}>
                {SPECIALTIES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name[loc]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel htmlFor="ad-fee">{t("fee")}</FieldLabel>
              <Input id="ad-fee" type="number" dir="ltr" min={1} {...addForm.register("feeToman", { valueAsNumber: true })} />
            </div>
            <div>
              <FieldLabel htmlFor="ad-exp">{t("experienceYears")}</FieldLabel>
              <Input id="ad-exp" type="number" dir="ltr" min={0} max={60} {...addForm.register("experienceYears", { valueAsNumber: true })} />
            </div>
            <div>
              <FieldLabel htmlFor="ad-types">{t("visitTypes")}</FieldLabel>
              <div className="flex gap-4 pt-2.5 text-sm font-semibold">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary" {...addForm.register("inPerson")} />
                  {t("inPerson")}
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary" {...addForm.register("online")} />
                  {t("online")}
                </label>
              </div>
            </div>
          </div>
          <Button className="mt-4" type="submit" disabled={addForm.formState.isSubmitting}>
            <Plus className="h-4 w-4" />
            {t("addDoctorSubmit")}
          </Button>
        </form>
      </Card>

      <Card className="mt-5 p-6">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Settings className="h-5 w-5 text-primary" />
          {t("settingsTitle")}
        </h2>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={settingsForm.handleSubmit(onSettings)} noValidate>
          <div>
            <FieldLabel htmlFor="cs-name-fa">{t("clinicNameFa")}</FieldLabel>
            <Input id="cs-name-fa" dir="rtl" {...settingsForm.register("nameFa")} />
          </div>
          <div>
            <FieldLabel htmlFor="cs-name-en">{t("clinicNameEn")}</FieldLabel>
            <Input id="cs-name-en" dir="ltr" {...settingsForm.register("nameEn")} />
          </div>
          <div>
            <FieldLabel htmlFor="cs-address-fa">{t("addressFa")}</FieldLabel>
            <Input id="cs-address-fa" dir="rtl" {...settingsForm.register("addressFa")} />
          </div>
          <div>
            <FieldLabel htmlFor="cs-address-en">{t("addressEn")}</FieldLabel>
            <Input id="cs-address-en" dir="ltr" {...settingsForm.register("addressEn")} />
          </div>
          <div>
            <FieldLabel htmlFor="cs-phone">{t("phone")}</FieldLabel>
            <Input id="cs-phone" dir="ltr" {...settingsForm.register("phone")} />
          </div>
          <div>
            <FieldLabel htmlFor="cs-insurances">{t("insurances")}</FieldLabel>
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1.5 text-sm font-semibold">
              {INSURANCES.map((ins) => (
                <label key={ins.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={insuranceIds.includes(ins.id)}
                    onChange={() => toggleInsurance(ins.id)}
                  />
                  {ins.name[loc]}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={settingsForm.formState.isSubmitting}>
              <Save className="h-4 w-4" />
              {t("saveSettings")}
            </Button>
          </div>
        </form>
      </Card>

      <SubscriptionSection />
    </>
  );
}
