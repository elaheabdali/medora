import { getTranslations, setRequestLocale } from "next-intl/server";

/**
 * Privacy Policy (Phase 8) — bilingual, demo-scoped: what demo data
 * is stored, how it is used, cookies, retention.
 */
export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Legal");
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-black">{t("privacyTitle")}</h1>
      <p className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 leading-7 font-bold">
        {t("privacyIntro")}
      </p>
      <section className="mt-8 space-y-6 leading-7">
        <div>
          <h2 className="text-lg font-extrabold">{t("privacyCollectTitle")}</h2>
          <p className="mt-1 text-muted">{t("privacyCollectBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("privacyUseTitle")}</h2>
          <p className="mt-1 text-muted">{t("privacyUseBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("privacyCookiesTitle")}</h2>
          <p className="mt-1 text-muted">{t("privacyCookiesBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("privacyRetentionTitle")}</h2>
          <p className="mt-1 text-muted">{t("privacyRetentionBody")}</p>
        </div>
        <div>
          <h2 className="text-lg font-extrabold">{t("privacyContactTitle")}</h2>
          <p className="mt-1 text-muted">{t("privacyContactBody")}</p>
        </div>
      </section>
      <p className="mt-10 text-sm text-muted">{t("updated")}</p>
    </main>
  );
}
