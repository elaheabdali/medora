import { getTranslations, setRequestLocale } from "next-intl/server";
import { PanelShell } from "@/components/PanelShell";
import { Card } from "@/components/ui/Card";
import { getClinic, getSpecialty } from "@/lib/seed";
import { listDoctors, listStaff, tenantContextForUser } from "@/lib/tenant";
import { findUserById } from "@/lib/users";
import { requireRole } from "@/server/guard";

export default async function ClinicPanelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole(locale, "secretary");
  const user = findUserById(session.userId);
  if (!user) return null;
  const t = await getTranslations("Panel");
  const loc = locale as "fa" | "en";

  // Scoped strictly to the secretary's own clinic via the tenant layer.
  const ctx = tenantContextForUser(user);
  if (!ctx) return null;
  const clinic = getClinic(user.clinicId as string);
  const doctors = listDoctors(ctx);
  const staff = listStaff(ctx);

  return (
    <PanelShell user={user} locale={locale} clinicName={clinic.name[loc]}>
      <div className="space-y-6">
        <Card className="p-6">
          <h1 className="text-2xl font-black">{clinic.name[loc]}</h1>
          <p className="mt-3 leading-7 text-muted">{t("clinicNote")}</p>
          <div className="mt-5 grid grid-cols-2 gap-4 text-center">
            <div className="rounded-2xl bg-surface-muted p-4">
              <p className="text-2xl font-black text-primary">{doctors.length}</p>
              <p className="mt-1 text-xs font-bold text-muted">{t("doctorsInClinic")}</p>
            </div>
            <div className="rounded-2xl bg-surface-muted p-4">
              <p className="text-2xl font-black text-primary">{staff.length}</p>
              <p className="mt-1 text-xs font-bold text-muted">{t("staffInClinic")}</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <h2 className="text-base font-extrabold">{t("doctorsInClinic")}</h2>
          <ul className="mt-3 divide-y divide-border text-sm">
            {doctors.map((d) => (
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
