"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "./ui/Button";
import { FieldLabel, Input } from "./ui/Field";

const schema = z.object({
  clinicName: z.string().min(2),
  contactName: z.string().min(2),
  phone: z.string().regex(/^[0-9+\-\s]{8,15}$/),
});
type FormValues = z.infer<typeof schema>;

/**
 * "For clinics" lead form (Phase 1 demo): React Hook Form + Zod validation,
 * client-side only — submissions are acknowledged locally, no backend yet.
 */
export function ClinicLeadForm() {
  const t = useTranslations("ForClinics");
  const [submitted, setSubmitted] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  if (submitted) {
    return (
      <div className="flex items-start gap-3 rounded-2xl bg-primary-muted p-4 text-sm leading-6">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <p>{t("success")}</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(() => setSubmitted(true))} noValidate className="space-y-3">
      <div>
        <FieldLabel htmlFor="lead-clinic">{t("clinicName")}</FieldLabel>
        <Input id="lead-clinic" {...register("clinicName")} aria-invalid={!!errors.clinicName} />
        {errors.clinicName && <p className="mt-1 text-xs font-semibold text-red-600">{t("required")}</p>}
      </div>
      <div>
        <FieldLabel htmlFor="lead-name">{t("contactName")}</FieldLabel>
        <Input id="lead-name" {...register("contactName")} aria-invalid={!!errors.contactName} />
        {errors.contactName && <p className="mt-1 text-xs font-semibold text-red-600">{t("required")}</p>}
      </div>
      <div>
        <FieldLabel htmlFor="lead-phone">{t("phone")}</FieldLabel>
        <Input id="lead-phone" inputMode="tel" {...register("phone")} aria-invalid={!!errors.phone} />
        {errors.phone && <p className="mt-1 text-xs font-semibold text-red-600">{t("phoneInvalid")}</p>}
      </div>
      <Button type="submit" variant="accent" className="w-full" disabled={isSubmitting}>
        {t("submit")}
      </Button>
    </form>
  );
}
