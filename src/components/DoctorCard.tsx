"use client";

import { Building2, CalendarClock, Heart, MapPin, Star, Video, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { formatDate, formatFee, formatTime } from "@/lib/dates";
import { getClinic, getSpecialty } from "@/lib/seed";
import type { Doctor } from "@/lib/types";
import { useUiStore } from "@/lib/ui-store";
import { Badge } from "./ui/Card";

/**
 * Doctor card used by discovery and the landing's featured section.
 * The earliest slot is computed on the server and passed in as ISO so the
 * card stays a pure render (no client-side date drift between locales).
 * The rating props are the live aggregate from the real review rows
 * (see lib/reviews.ts) — a doctor with no reviews yet passes
 * rating null and the card says so instead of showing an invented
 * number.
 */
export function DoctorCard({
  doctor,
  earliestIso,
  earliestTime,
  rating,
  reviewsCount,
}: {
  doctor: Doctor;
  earliestIso: string | null;
  earliestTime: string | null;
  rating: number | null;
  reviewsCount: number;
}) {
  const t = useTranslations("Doctors");
  const locale = useLocale() as "fa" | "en";
  const specialty = getSpecialty(doctor.specialtyId);
  const clinic = getClinic(doctor.clinicId);
  const favorites = useUiStore((s) => s.favorites);
  const toggleFavorite = useUiStore((s) => s.toggleFavorite);
  const isFavorite = favorites.includes(doctor.id);
  const initials = doctor.name.en.replace("Dr. ", "").split(" ").map((p) => p[0]).slice(0, 2).join("");

  return (
    <article className="card-lift relative flex h-full flex-col rounded-3xl border border-border bg-surface p-5">
      <button
        type="button"
        onClick={() => toggleFavorite(doctor.id)}
        aria-pressed={isFavorite}
        aria-label={t("favorite")}
        className="absolute end-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface transition hover:border-accent"
      >
        <Heart className={`h-4 w-4 ${isFavorite ? "fill-accent text-accent" : "text-muted"}`} />
      </button>

      <div className="flex items-start gap-4">
        {doctor.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={doctor.photoUrl} alt={doctor.name[locale]} className="h-16 w-16 rounded-2xl object-cover" />
        ) : (
          <span
            aria-hidden
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-primary-muted text-lg font-extrabold text-primary"
          >
            {initials}
          </span>
        )}
        <div className="min-w-0">
          <h3 className="truncate font-bold">{doctor.name[locale]}</h3>
          <p className="mt-0.5 text-sm text-primary">{specialty.name[locale]}</p>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Star className="h-3.5 w-3.5 fill-accent text-accent" />
            {rating === null ? (
              <span>{t("noReviews")}</span>
            ) : (
              <>
                <span className="font-bold text-foreground">{rating.toFixed(1)}</span>
                <span>
                  ({reviewsCount} {t("reviews")})
                </span>
              </>
            )}
            <span aria-hidden>·</span>
            <span>
              {doctor.experienceYears} {t("yearsExp")}
            </span>
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-1.5 text-sm text-muted">
        <p className="flex items-center gap-1.5">
          <Building2 className="h-4 w-4 shrink-0 text-primary" />
          {clinic.name[locale]}
        </p>
        <p className="flex items-center gap-1.5">
          <MapPin className="h-4 w-4 shrink-0 text-primary" />
          {doctor.city[locale]}
          <span aria-hidden>·</span>
          <Wallet className="h-4 w-4 shrink-0 text-primary" />
          {formatFee(doctor.feeToman, locale)} {t("toman")}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {doctor.visitTypes.map((type) => (
          <Badge key={type} tone={type === "online" ? "accent" : "primary"}>
            {type === "online" ? <Video className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
            {t(type === "online" ? "online" : "inPerson")}
          </Badge>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4">
        <p className="flex items-center gap-1.5 text-sm">
          <CalendarClock className="h-4 w-4 shrink-0 text-primary" />
          {earliestIso ? (
            <span>
              <span className="text-muted">{t("earliest")} </span>
              <strong>
                {formatDate(new Date(earliestIso), locale)} · {formatTime(earliestTime ?? "", locale)}
              </strong>
            </span>
          ) : (
            <span className="text-muted">{t("fullyBooked")}</span>
          )}
        </p>
        <Link
          href={`/doctors/${doctor.id}`}
          className="shrink-0 rounded-xl bg-primary px-3.5 py-2 text-sm font-bold text-primary-foreground transition hover:opacity-90"
        >
          {t("viewProfile")}
        </Link>
      </div>
    </article>
  );
}
