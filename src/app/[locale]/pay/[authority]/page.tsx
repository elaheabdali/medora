import { ShieldCheck } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MockPayActions } from "@/components/MockPayActions";
import { Card } from "@/components/ui/Card";
import { appointmentStore } from "@/lib/booking";
import { getClinic, getDoctor } from "@/lib/seed";
import { getPlan } from "@/lib/subscriptions";
import { findIntentByAuthority } from "@/server/db-sync";

/**
 * The mock gateway's hosted payment page (Phase 6).
 *
 * Only mock-provider authorities resolve here — a Zarinpal payment
 * sends the payer to Zarinpal's own page instead. The page shows what
 * is being paid for (resolved server-side from the intent) and the
 * exact amount the gateway recorded; the payer's choice is posted to
 * the mock-decision route, which returns the real callback URL.
 */
export default async function MockPayPage({
  params,
}: {
  params: Promise<{ locale: string; authority: string }>;
}) {
  const { locale, authority } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Billing");
  const loc = locale as "fa" | "en";

  // Read-through: this page may be served by a different serverless
  // instance than the one that minted the authority — resolve it from
  // Neon when the in-memory cache misses instead of reporting it
  // as unknown.
  const intent = await findIntentByAuthority(authority);
  const known = intent && intent.provider === "mock";

  let description = "";
  if (intent?.purpose === "visit_fee") {
    const appointment = appointmentStore.getById(intent.refId);
    const doctor = appointment ? getDoctor(appointment.doctorId) : undefined;
    description = `${t("mockVisitFee")}${doctor ? ` — ${doctor.name[loc]}` : ""}${
      appointment ? ` · ${appointment.dateKey} ${appointment.time}` : ""
    }`;
  } else if (intent?.purpose === "subscription") {
    const plan = intent.planId ? getPlan(intent.planId) : undefined;
    const clinic = getClinic(intent.clinicId);
    description = `${t("mockSubscription")}${plan ? ` — ${plan.name[loc]}` : ""} · ${clinic.name[loc]}`;
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl items-center px-4 py-10">
      <Card className="w-full p-6">
        <p className="flex items-center gap-2 text-sm font-bold text-primary">
          <ShieldCheck className="h-5 w-5" />
          {t("mockGateway")}
        </p>
        <h1 className="mt-2 text-2xl font-black">{t("mockTitle")}</h1>
        {!known ? (
          <p className="mt-4 leading-7 text-muted">{t("mockUnknown")}</p>
        ) : (
          <>
            <p className="mt-3 leading-7 text-muted">{t("mockSubtitle")}</p>
            <dl className="mt-5 space-y-2 rounded-2xl bg-surface-muted p-4 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("mockDescription")}</dt>
                <dd className="text-end font-semibold">{description}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("mockAmount")}</dt>
                <dd className="font-black">
                  {intent.amount.toLocaleString(loc === "fa" ? "fa-IR" : "en-US")} {t("toman")}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("mockAuthority")}</dt>
                <dd dir="ltr" className="font-mono text-xs">
                  {intent.authority}
                </dd>
              </div>
            </dl>
            <MockPayActions authority={intent.authority} />
            <p className="mt-5 text-xs leading-5 text-muted">{t("mockNote")}</p>
          </>
        )}
      </Card>
    </main>
  );
}
