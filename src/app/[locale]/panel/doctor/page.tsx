import { getTranslations, setRequestLocale } from "next-intl/server";
import { PanelShell } from "@/components/PanelShell";
import { Card } from "@/components/ui/Card";
import { getClinic, getSpecialty } from "@/lib/seed";
import { getDoctorInScope, listDoctors, tenantContextForUser } from "@/lib/tenant";
import { findUserById } from "@/lib/users";
import { requireRole } from "@/server/guard";

export default async function DoctorPanelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole(locale, "doctor");
  const user = findUserById(session.userId);
  if (!user) return null;
  const t = await getTranslations("Panel");
  const loc = locale as "fa" | "en";

  // Tenant scope is re-derived from the user record (never trusted from
  // the cookie claim) — this panel can only ever see its own clinic.
  const ctx = tenantContextForUser(user);
  if (!ctx) return null;
  const clinic = getClinic(user.clinicId as string);
  const colleagues = listDoctors(ctx);
  const profile = user.doctorId ? getDoctorInScope(ctx, user.doctorId) : undefined;

  return (
    <PanelShell user={user} locale={locale} clinicName={clinic.name[loc]}>
      <div className="space-y-6">
        <Card className="p-6">
          <h1 className="text-2xl font-black">{t("overview")}</h1>
          <p className="mt-3 leading-7 text-muted">{t("doctorNote")}</p>
          {profile && (
            <p className="mt-4 text-sm text-muted">
              {getSpecialty(profile.specialtyId).name[loc]} · {clinic.name[loc]}
            </p>
          )}
        </Card>
        <Card className="p-6">
          <h2 className="text-base font-extrabold">
            {t("colleagues")} ({colleagues.length})
          </h2>
          <ul className="mt-3 divide-y divide-border text-sm">
            {colleagues.map((d) => (
              <li key={d.id} className="flex items-center justify-between py-2.5">
                <span className="font-semibold">{d.name[loc]}</span>
                <span className="text-muted">{getSpecialty(d.specialtyId).name[loc]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </PanelShell>
  );
}
