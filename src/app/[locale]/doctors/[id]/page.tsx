import { ArrowLeft, Building2, Clock, MapPin, Phone, ShieldCheck, Star, Video, Wallet } from "lucide-react";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BookingCalendar } from "@/components/BookingCalendar";
import { DoctorReviewsSection } from "@/components/DoctorReviews";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Badge, Card } from "@/components/ui/Card";
import { formatFee } from "@/lib/dates";
import { reviewAggregate } from "@/lib/reviews";
import { getClinic, getDoctor, getSpecialty, insuranceName } from "@/lib/seed";
import { Link } from "@/i18n/navigation";

export default async function DoctorDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const loc = locale as "fa" | "en";
  const doctor = getDoctor(id);
  if (!doctor || doctor.active === false) notFound();

  const t = await getTranslations("DoctorDetail");
  const td = await getTranslations("Doctors");
  const specialty = getSpecialty(doctor.specialtyId);
  const clinic = getClinic(doctor.clinicId);
  // Live review numbers (real rows only — see lib/reviews.ts).
  const agg = reviewAggregate(doctor.id);
  const initials = doctor.name.en.replace("Dr. ", "").split(" ").map((p) => p[0]).slice(0, 2).join("");

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <Link href="/doctors" className="inline-flex items-center gap-1.5 text-sm font-bold text-primary transition hover:opacity-80">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
          {t("back")}
        </Link>

        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <Card className="p-6">
              <div className="flex flex-wrap items-start gap-4">
                {doctor.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doctor.photoUrl} alt={doctor.name[loc]} className="h-20 w-20 rounded-3xl object-cover" />
                ) : (
                  <span
                    aria-hidden
                    className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-primary-muted text-2xl font-black text-primary"
                  >
                    {initials}
                  </span>
                )}
                <div>
                  <h1 className="text-2xl font-black">{doctor.name[loc]}</h1>
                  <p className="mt-1 font-semibold text-primary">{specialty.name[loc]}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                    <span className="flex items-center gap-1">
                      <Star className="h-4 w-4 fill-accent text-accent" />
                      {agg.average === null ? (
                        <span>{td("noReviews")}</span>
                      ) : (
                        <>
                          <strong className="text-foreground">{agg.average.toFixed(1)}</strong>
                          <span>
                            ({agg.count} {t("reviews")})
                          </span>
                        </>
                      )}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-4 w-4 text-primary" />
                      {t("experience")}: {doctor.experienceYears} {t("years")}
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="h-4 w-4 text-primary" />
                      {doctor.city[loc]}
                    </span>
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {doctor.visitTypes.map((type) => (
                      <Badge key={type} tone={type === "online" ? "accent" : "primary"}>
                        {type === "online" ? <Video className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
                        {td(type === "online" ? "online" : "inPerson")}
                      </Badge>
                    ))}
                    <Badge tone="muted">
                      <Wallet className="h-3 w-3" />
                      {t("fee")}: {formatFee(doctor.feeToman, loc)} {t("toman")}
                    </Badge>
                  </div>
                </div>
              </div>
              <h2 className="mt-6 font-bold">{t("about")}</h2>
              <p className="mt-2 leading-7 text-muted">{doctor.bio[loc]}</p>
              <h2 className="mt-6 font-bold">{t("insurances")}</h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {doctor.insurances.map((insurance) => (
                  <Badge key={insurance} tone="primary">
                    <ShieldCheck className="h-3 w-3" />
                    {insuranceName(insurance)[loc]}
                  </Badge>
                ))}
              </div>
            </Card>

            <Card className="p-6">
              <h2 className="flex items-center gap-2 font-bold">
                <Building2 className="h-5 w-5 text-primary" />
                {t("clinic")}
              </h2>
              <p className="mt-3 font-semibold">{clinic.name[loc]}</p>
              <p className="mt-1.5 flex items-start gap-1.5 text-sm leading-6 text-muted">
                <MapPin className="mt-1 h-4 w-4 shrink-0 text-primary" />
                {clinic.address[loc]}
              </p>
              <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted">
                <Phone className="h-4 w-4 text-primary" />
                <span dir="ltr">{clinic.phone}</span>
                <span aria-hidden>·</span>
                <Star className="h-4 w-4 fill-accent text-accent" />
                {t("clinicRating")}: {clinic.rating.toFixed(1)}
              </p>
            </Card>

            <DoctorReviewsSection doctorId={doctor.id} />
          </div>

          <Card className="h-fit p-6">
            <BookingCalendar
              doctorId={doctor.id}
              doctorName={doctor.name[loc]}
              clinicName={clinic.name[loc]}
              feeToman={doctor.feeToman}
              visitTypes={doctor.visitTypes}
            />
            <p className="mt-5 rounded-xl bg-accent-muted p-3 text-xs leading-5 text-accent">{t("availabilityNote")}</p>
          </Card>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
