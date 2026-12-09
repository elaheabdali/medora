"use client";

import { Star } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatDate, formatWeekday, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";
import { ButtonLink } from "./ui/Button";
import { EmptyState } from "./EmptyState";

/**
 * The patient's own reviews (Phase 11, "My reviews" tab): GET
 * /api/patient/reviews returns the review rows, and the doctor name
 * and visit date for each one come from the same /api/appointments
 * list the panel already uses, joined on appointmentId. A review
 * whose appointment is gone from the list still renders (doctor
 * unknown) instead of disappearing.
 */

interface PatientReview {
  id: string;
  appointmentId: string;
  rating: number;
  comment: string;
  createdAt: number;
}

interface AppointmentView {
  id: string;
  doctorId: string;
  date: string;
  doctorName: { fa: string; en: string };
}

export function MyReviews() {
  const t = useTranslations("Patient");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [reviews, setReviews] = useState<PatientReview[] | null>(null);
  const [appointments, setAppointments] = useState<AppointmentView[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("/api/patient/reviews"), fetch("/api/appointments")])
      .then(async ([reviewsRes, appointmentsRes]) => {
        if (!reviewsRes.ok || !appointmentsRes.ok) throw new Error("load");
        const reviewsData = (await reviewsRes.json()) as { reviews: PatientReview[] };
        const appointmentsData = (await appointmentsRes.json()) as { appointments: AppointmentView[] };
        if (!cancelled) {
          setReviews(reviewsData.reviews);
          setAppointments(appointmentsData.appointments);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReviews([]);
          setAppointments([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const byId = new Map((appointments ?? []).map((a) => [a.id, a]));

  return (
    <Card className="mt-5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <Star className="h-5 w-5 text-primary" />
        {t("myReviewsTitle")}
      </h2>
      {reviews === null ? (
        <p className="mt-2 text-sm text-muted">{t("loading")}</p>
      ) : reviews.length === 0 ? (
        <div className="mt-4">
          <EmptyState icon={<Star className="h-6 w-6" />} title={t("myReviewsEmpty")} />
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {reviews.map((review) => {
            const appointment = byId.get(review.appointmentId);
            const day = appointment ? parseDateKey(appointment.date) : null;
            return (
              <li key={review.id} className="rounded-2xl border border-border bg-background p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-extrabold">{appointment ? appointment.doctorName[loc] : "—"}</p>
                    {day && (
                      <p className="mt-0.5 text-sm text-muted">
                        {formatWeekday(day, loc)} — {formatDate(day, loc)}
                      </p>
                    )}
                  </div>
                  <Badge tone="accent">
                    {"★".repeat(review.rating)}
                    {"☆".repeat(5 - review.rating)}
                  </Badge>
                </div>
                {review.comment && <p className="mt-2 text-sm leading-6">{review.comment}</p>}
                {appointment && (
                  <div className="mt-3">
                    <ButtonLink size="sm" variant="outline" href={`/doctors/${appointment.doctorId}`}>
                      {t("viewDoctor")}
                    </ButtonLink>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
