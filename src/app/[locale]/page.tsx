import {
  Activity,
  Baby,
  Bone,
  Brain,
  CalendarCheck2,
  CheckCircle2,
  Eye,
  HeartPulse,
  Search,
  Sparkles,
  Stethoscope,
  Video,
} from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ClinicLeadForm } from "@/components/ClinicLeadForm";
import { DoctorCard } from "@/components/DoctorCard";
import { Reveal } from "@/components/Reveal";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Badge, Card } from "@/components/ui/Card";
import { ButtonLink } from "@/components/ui/Button";
import { getEarliestSlot } from "@/lib/doctors";
import { reviewAggregate } from "@/lib/reviews";
import { CLINICS, DOCTORS, SPECIALTIES } from "@/lib/seed";

const SPECIALTY_ICONS: Record<string, typeof HeartPulse> = {
  "heart-pulse": HeartPulse,
  sparkles: Sparkles,
  baby: Baby,
  bone: Bone,
  eye: Eye,
  stethoscope: Stethoscope,
  brain: Brain,
  activity: Activity,
};

const STEP_ICONS = [Search, CalendarCheck2, Video];

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const loc = locale as "fa" | "en";
  const t = await getTranslations("Landing");
  const tf = await getTranslations("ForClinics");
  const now = new Date();
  // Featured doctors: best live review aggregate first (real rows
  // only — unreviewed doctors sort last, never on an invented score).
  const featured = [...DOCTORS]
    .sort((a, b) => {
      const aggA = reviewAggregate(a.id);
      const aggB = reviewAggregate(b.id);
      return (aggB.average ?? -1) - (aggA.average ?? -1) || aggB.count - aggA.count;
    })
    .slice(0, 4);

  return (
    <>
      <SiteHeader />
      <main>
        {/* Hero */}
        <section className="border-b border-border bg-primary-muted/40">
          <div className="mx-auto max-w-6xl px-4 py-14 md:py-20">
            <Reveal>
              <Badge tone="accent">{t("heroBadge")}</Badge>
              <h1 className="mt-4 max-w-3xl text-3xl font-black leading-snug md:text-5xl md:leading-tight">
                {t("heroTitle")}
              </h1>
              <p className="mt-4 max-w-2xl leading-7 text-muted">{t("heroSubtitle")}</p>
            </Reveal>
            <Reveal delay={0.08}>
              <form action={`/${locale}/doctors`} method="get" className="mt-7 flex max-w-2xl gap-2">
                <label htmlFor="hero-q" className="sr-only">
                  {t("heroSearchButton")}
                </label>
                <input
                  id="hero-q"
                  name="q"
                  placeholder={t("heroSearchPlaceholder")}
                  className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm transition focus:border-primary focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground transition hover:opacity-90"
                >
                  <Search className="h-4 w-4" />
                  {t("heroSearchButton")}
                </button>
              </form>
            </Reveal>
            <Reveal delay={0.14}>
              <dl className="mt-10 flex flex-wrap gap-8">
                {[
                  { value: DOCTORS.length, label: t("heroStatDoctors") },
                  { value: CLINICS.length, label: t("heroStatClinics") },
                  { value: SPECIALTIES.length, label: t("heroStatSpecialties") },
                ].map((stat) => (
                  <div key={stat.label}>
                    <dt className="sr-only">{stat.label}</dt>
                    <dd className="text-2xl font-black text-primary">{stat.value}</dd>
                    <dd className="text-sm text-muted">{stat.label}</dd>
                  </div>
                ))}
              </dl>
            </Reveal>
          </div>
        </section>

        {/* How it works */}
        <section className="mx-auto max-w-6xl px-4 py-14">
          <Reveal>
            <h2 className="text-2xl font-extrabold">{t("howTitle")}</h2>
            <p className="mt-2 text-muted">{t("howSubtitle")}</p>
          </Reveal>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {(["find", "book", "visit"] as const).map((key, i) => {
              const Icon = STEP_ICONS[i];
              return (
                <Reveal key={key} delay={i * 0.07}>
                  <Card className="h-full p-5">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="mt-3 font-bold">{t(`steps.${key}.title`)}</h3>
                    <p className="mt-2 text-sm leading-6 text-muted">{t(`steps.${key}.desc`)}</p>
                  </Card>
                </Reveal>
              );
            })}
          </div>
        </section>

        {/* Specialties */}
        <section id="specialties" className="border-y border-border bg-surface-muted/40">
          <div className="mx-auto max-w-6xl px-4 py-14">
            <Reveal>
              <h2 className="text-2xl font-extrabold">{t("specialtiesTitle")}</h2>
              <p className="mt-2 text-muted">{t("specialtiesSubtitle")}</p>
            </Reveal>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {SPECIALTIES.map((specialty, i) => {
                const Icon = SPECIALTY_ICONS[specialty.icon] ?? Activity;
                const count = DOCTORS.filter((d) => d.specialtyId === specialty.id).length;
                return (
                  <Reveal key={specialty.id} delay={Math.min(i * 0.04, 0.25)}>
                    <a
                      href={`/${locale}/doctors?specialty=${specialty.id}`}
                      className="card-lift flex items-center gap-3 rounded-2xl border border-border bg-surface p-4"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-muted text-primary">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span>
                        <span className="block text-sm font-bold">{specialty.name[loc]}</span>
                        <span className="block text-xs text-muted">
                          {count} {t("heroStatDoctors")}
                        </span>
                      </span>
                    </a>
                  </Reveal>
                );
              })}
            </div>
          </div>
        </section>

        {/* Featured doctors */}
        <section className="mx-auto max-w-6xl px-4 py-14">
          <Reveal>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-2xl font-extrabold">{t("featuredTitle")}</h2>
                <p className="mt-2 text-muted">{t("featuredSubtitle")}</p>
              </div>
              <ButtonLink href="/doctors" variant="outline">
                {t("viewAllDoctors")}
              </ButtonLink>
            </div>
          </Reveal>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {featured.map((doctor, i) => {
              const slot = getEarliestSlot(doctor, now);
              const agg = reviewAggregate(doctor.id);
              return (
                <Reveal key={doctor.id} delay={Math.min(i * 0.05, 0.2)}>
                  <DoctorCard
                    doctor={doctor}
                    earliestIso={slot?.date.toISOString() ?? null}
                    earliestTime={slot?.time ?? null}
                    rating={agg.average}
                    reviewsCount={agg.count}
                  />
                </Reveal>
              );
            })}
          </div>
        </section>

        {/* For clinics */}
        <section id="for-clinics" className="border-t border-border bg-primary-muted/40">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-2">
            <Reveal>
              <div>
                <Badge>{t("clinicsTeaser")}</Badge>
                <h2 className="mt-3 text-2xl font-extrabold">{tf("title")}</h2>
                <p className="mt-3 leading-7 text-muted">{tf("subtitle")}</p>
                <ul className="mt-5 space-y-2.5 text-sm">
                  {(["p1", "p2", "p3"] as const).map((point) => (
                    <li key={point} className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                      {tf(`points.${point}`)}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
            <Reveal delay={0.08}>
              <Card className="p-5">
                <ClinicLeadForm />
              </Card>
            </Reveal>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
