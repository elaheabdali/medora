import { getTranslations, setRequestLocale } from "next-intl/server";
import { DoctorPanel } from "@/components/DoctorPanel";
import { PanelShell } from "@/components/PanelShell";
import { Card } from "@/components/ui/Card";
import { getClinic, getSpecialty } from "@/lib/seed";
import { ensureVisitSeed } from "@/lib/patient-seed";
import { getDoctorInScope, tenantContextForUser } from "@/lib/tenant";
import { findUserById } from "@/lib/users";
import { requireRole } from "@/server/guard";

export default async function DoctorPanelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole(locale, "doctor");
  const user = findUserById(session.userId);
  if (!user) return null;
  // Phase 7: the demo's imminent online visit appears in the queue
  // with its Join entry point.
  ensureVisitSeed();
  const t = await getTranslations("Panel");
  const loc = locale as "fa" | "en";

  // Tenant scope is re-derived from the user record (never trusted from
  // the cookie claim) — this panel can only ever see its own clinic.
  const ctx = tenantContextForUser(user);
  if (!ctx) return null;
  const clinic = getClinic(user.clinicId as string);
  const profile = user.doctorId ? getDoctorInScope(ctx, user.doctorId) : undefined;

  return (
    <PanelShell user={user} locale={locale} clinicName={clinic.name[loc]}>
      <Card className="p-6">
        <h1 className="text-2xl font-black">{t("overview")}</h1>
        <p className="mt-3 leading-7 text-muted">{t("doctorNote")}</p>
        {profile && (
          <p className="mt-4 text-sm text-muted">
            {getSpecialty(profile.specialtyId).name[loc]} · {clinic.name[loc]}
          </p>
        )}
      </Card>
      <DoctorPanel />
    </PanelShell>
  );
}
