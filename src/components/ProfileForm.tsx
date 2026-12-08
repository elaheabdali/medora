"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { BLOOD_TYPES } from "@/lib/patient";
import { Card } from "./ui/Card";
import { Button } from "./ui/Button";
import { FieldLabel, Input, Select } from "./ui/Field";
import { JalaliDateInput } from "./JalaliDateInput";

/**
 * Patient profile form (Phase 4): React Hook Form + Zod on the client,
 * the same validation re-run on the server (PATCH /api/patient/profile),
 * including the Iranian national-code checksum — client checks catch
 * typos early, server checks are the authority, and server error codes
 * are mapped back to localised messages.
 */

const formSchema = z.object({
  fullNameFa: z.string().min(1).max(120),
  fullNameEn: z.string().min(1).max(120),
  nationalCode: z.string().regex(/^(\d{10})?$/, "invalid_input"),
  birthDate: z.string().max(10),
  gender: z.enum(["female", "male", "other", ""]),
  bloodType: z.enum([...BLOOD_TYPES, ""]),
  allergies: z.string().max(500),
  medicalNotes: z.string().max(1000),
});

type FormValues = z.infer<typeof formSchema>;

interface ProfileResponse {
  profile: {
    fullName: { fa: string; en: string };
    nationalCode: string;
    birthDate: string;
    gender: string;
    bloodType: string;
    allergies: string;
    medicalNotes: string;
  };
}

const ERROR_KEYS = ["invalid_national_code", "invalid_birth_date", "invalid_input", "not_found", "unauthorized", "forbidden"] as const;

export function ProfileForm() {
  const t = useTranslations("Patient");
  const locale = useLocale();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Plain-state mirror of the birth-date form value for the Jalali
  // picker (react-hook-form's watch() is not compiler-memoizable).
  const [birthIso, setBirthIso] = useState("");

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      fullNameFa: "",
      fullNameEn: "",
      nationalCode: "",
      birthDate: "",
      gender: "",
      bloodType: "",
      allergies: "",
      medicalNotes: "",
    },
  });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/patient/profile")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: ProfileResponse) => {
        if (cancelled) return;
        form.reset({
          fullNameFa: data.profile.fullName.fa,
          fullNameEn: data.profile.fullName.en,
          nationalCode: data.profile.nationalCode,
          birthDate: data.profile.birthDate,
          gender: (data.profile.gender || "") as FormValues["gender"],
          bloodType: (data.profile.bloodType || "") as FormValues["bloodType"],
          allergies: data.profile.allergies,
          medicalNotes: data.profile.medicalNotes,
        });
        setBirthIso(data.profile.birthDate);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setError(t("errors.generic"));
      });
    return () => {
      cancelled = true;
    };
    // form.reset identity is stable enough for a one-shot load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errorMessage = (code: string | undefined) => {
    const key = (ERROR_KEYS as readonly string[]).includes(code ?? "") ? (code as string) : "generic";
    return t(`errors.${key}`);
  };

  async function onSubmit(values: FormValues) {
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/patient/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: { fa: values.fullNameFa, en: values.fullNameEn },
          nationalCode: values.nationalCode,
          birthDate: values.birthDate,
          gender: values.gender,
          bloodType: values.bloodType,
          allergies: values.allergies,
          medicalNotes: values.medicalNotes,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "generic");
      }
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err instanceof Error ? err.message : undefined));
    }
  }

  const fieldError = (name: keyof FormValues) =>
    form.formState.errors[name] ? <p className="mt-1 text-xs text-red-600 dark:text-red-400">{t("errors.invalid_input")}</p> : null;

  return (
    <Card className="mt-5 p-6">
      <h2 className="text-lg font-black">{t("profileTitle")}</h2>
      {saved && <p className="mt-3 rounded-xl bg-primary-muted px-3 py-2 text-sm font-bold text-primary">{t("profileSaved")}</p>}
      {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!loaded ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : (
        <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <div>
            <FieldLabel htmlFor="pf-name-fa">{t("fullNameFa")}</FieldLabel>
            <Input id="pf-name-fa" dir="rtl" {...form.register("fullNameFa")} />
            {fieldError("fullNameFa")}
          </div>
          <div>
            <FieldLabel htmlFor="pf-name-en">{t("fullNameEn")}</FieldLabel>
            <Input id="pf-name-en" dir="ltr" {...form.register("fullNameEn")} />
            {fieldError("fullNameEn")}
          </div>
          <div>
            <FieldLabel htmlFor="pf-national">{t("nationalCode")}</FieldLabel>
            <Input id="pf-national" dir="ltr" inputMode="numeric" placeholder="0012345679" {...form.register("nationalCode")} />
            {fieldError("nationalCode")}
          </div>
          <div>
            <FieldLabel htmlFor="pf-birth">{t("birthDate")}</FieldLabel>
            {locale === "fa" ? (
              <>
                {/* Jalali day/month/year selects. The stored form value
                    stays the ISO Gregorian key: the picker converts at
                    the UI boundary only. The hidden registered input
                    keeps the existing react-hook-form wiring (the field
                    is still validated and submitted as birthDate). */}
                <JalaliDateInput
                  id="pf-birth"
                  value={birthIso}
                  onChange={(iso) => {
                    setBirthIso(iso);
                    form.setValue("birthDate", iso, { shouldDirty: true, shouldValidate: true });
                  }}
                />
                <input type="hidden" {...form.register("birthDate")} />
              </>
            ) : (
              <Input id="pf-birth" type="date" dir="ltr" {...form.register("birthDate")} />
            )}
            {fieldError("birthDate")}
          </div>
          <div>
            <FieldLabel htmlFor="pf-gender">{t("gender")}</FieldLabel>
            <Select id="pf-gender" {...form.register("gender")}>
              <option value="">{t("genderUnset")}</option>
              <option value="female">{t("genderFemale")}</option>
              <option value="male">{t("genderMale")}</option>
              <option value="other">{t("genderOther")}</option>
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="pf-blood">{t("bloodType")}</FieldLabel>
            <Select id="pf-blood" {...form.register("bloodType")}>
              <option value="">{t("bloodUnset")}</option>
              {BLOOD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="pf-allergies">{t("allergies")}</FieldLabel>
            <Input id="pf-allergies" {...form.register("allergies")} />
          </div>
          <div>
            <FieldLabel htmlFor="pf-notes">{t("medicalNotes")}</FieldLabel>
            <Input id="pf-notes" {...form.register("medicalNotes")} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Save className="h-4 w-4" />
              {form.formState.isSubmitting ? t("saving") : t("saveProfile")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
