import { getTranslations, setRequestLocale } from "next-intl/server";
import { AiTriageChat } from "@/components/AiTriageChat";
import { MedicalRecord } from "@/components/MedicalRecord";
import { MyAppointments } from "@/components/MyAppointments";
import { NotificationsFeed } from "@/components/NotificationsFeed";
import { PanelShell } from "@/components/PanelShell";
import { PatientDashboard } from "@/components/PatientDashboard";
import { ProfileForm } from "@/components/ProfileForm";
import { Card } from "@/components/ui/Card";
import { ButtonLink } from "@/components/ui/Button";
import { findUserById } from "@/lib/users";
import { ensurePatientSeed, ensureVisitSeed } from "@/lib/patient-seed";
import { requireRole } from "@/server/guard";

export default async function PatientPanelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole(locale, "patient");
  const user = findUserById(session.userId);
  if (!user) return null;
  // Phase 4: the demo patient's history/records are seeded into the real
  // stores before anything renders, so the panel below shows real data.
  ensurePatientSeed();
  // Phase 7: the imminent online visit (with its Join entry point in
  // My Appointments) is seeded on demand, separately from the record
  // seed above.
  ensureVisitSeed();
  const t = await getTranslations("Panel");
  const loc = locale as "fa" | "en";

  return (
    <PanelShell user={user} locale={locale}>
      <Card className="p-6">
        <h1 className="text-2xl font-black">{t("overview")}</h1>
        <p className="mt-3 leading-7 text-muted">{t("patientNote")}</p>
        <div className="mt-5">
          <ButtonLink href="/doctors">{t("findDoctors")}</ButtonLink>
        </div>
        <p className="mt-5 text-sm text-muted">
          {t("signedInAs")}: <span className="font-bold text-foreground">{user.name[loc]}</span> ·{" "}
          <span dir="ltr">{user.phone}</span>
        </p>
      </Card>
      <PatientDashboard />
      <AiTriageChat />
      <NotificationsFeed />
      <MyAppointments />
      <MedicalRecord />
      <ProfileForm />
    </PanelShell>
  );
}
