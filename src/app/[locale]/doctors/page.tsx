import { SearchX } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { DoctorCard } from "@/components/DoctorCard";
import { DoctorsFilters } from "@/components/DoctorsFilters";
import { EmptyState } from "@/components/EmptyState";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SmartSuggestions } from "@/components/SmartSuggestions";
import { getEarliestSlot, parseFilters, searchDoctors } from "@/lib/doctors";
import { reviewAggregate } from "@/lib/reviews";

export default async function DoctorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const loc = locale as "fa" | "en";
  const t = await getTranslations("Doctors");
  const filters = parseFilters(await searchParams);
  const now = new Date();
  const doctors = searchDoctors(filters, now);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <h1 className="text-3xl font-black">{t("title")}</h1>
        <p className="mt-2 max-w-2xl text-muted">{t("subtitle")}</p>

        <div className="mt-6">
          <Suspense fallback={null}>
            <SmartSuggestions />
          </Suspense>
        </div>

        <div className="mt-6">
          <Suspense fallback={null}>
            <DoctorsFilters initial={filters} locale={loc} />
          </Suspense>
        </div>

        <p className="mt-6 text-sm font-semibold text-muted" aria-live="polite">
          {doctors.length} {t("results")}
        </p>

        {doctors.length === 0 ? (
          <div className="mt-4">
            <EmptyState icon={<SearchX className="h-6 w-6" />} title={t("noResults")} />
          </div>
        ) : (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {doctors.map((doctor) => {
              const slot = getEarliestSlot(doctor, now);
              const agg = reviewAggregate(doctor.id);
              return (
                <DoctorCard
                  key={doctor.id}
                  doctor={doctor}
                  earliestIso={slot?.date.toISOString() ?? null}
                  earliestTime={slot?.time ?? null}
                  rating={agg.average}
                  reviewsCount={agg.count}
                />
              );
            })}
          </div>
        )}

      </main>
      <SiteFooter />
    </>
  );
}
