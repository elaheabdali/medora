import { getTranslations, setRequestLocale } from "next-intl/server";

/**
 * Terms of Service (Phase 8) — bilingual, with the demo disclaimer up
 * front: nothing here is a real medical service and no real money or
 * real personal data is involved.
 */
export default async function TermsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Legal");
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-black">{t("termsTitle")}</h1>
      <p className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 leading-7 font-bold">
        {t("termsIntro")}
      </p>
      <section className="mt-8 space-y-6 leading-7">
        <div>
          <h2 className="text-lg font-extrabold">{t("termsDemoTitle")}</h2>
          <p className="mt-1 text-muted">{t("termsDemoBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("termsAccountsTitle")}</h2>
          <p className="mt-1 text-muted">{t("termsAccountsBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("termsPaymentsTitle")}</h2>
          <p className="mt-1 text-muted">{t("termsPaymentsBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("termsDataTitle")}</h2>
          <p className="mt-1 text-muted">{t("termsDataBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("termsLiabilityTitle")}</h2>
          <p className="mt-1 text-muted">{t("termsLiabilityBody")}</p>
        </div>
      </section>
      <p className="mt-10 text-sm text-muted">{t("updated")}</p>
    </main>
  );
}
