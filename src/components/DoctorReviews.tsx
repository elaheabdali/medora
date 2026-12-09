"use client";

import { BadgeCheck, MessageSquare, Star } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatDate, formatWeekday, parseDateKey } from "@/lib/dates";
import { Badge, Card } from "./ui/Card";
import { Button } from "./ui/Button";
import { EmptyState } from "./EmptyState";
import { FieldLabel, Textarea } from "./ui/Field";

/**
 * Doctor reviews (Phase 10): the public review list + the verified
 * review form, for the doctor detail page and "My appointments".
 *
 * Trust rule (same as the Ela storefront): the form only appears for
 * a signed-in patient with a completed visit with this doctor that
 * has no review yet — eligibility is computed server-side from the
 * session (GET /api/doctors/:id/reviews), never trusted from the UI.
 */

export interface ReviewItem {
  id: string;
  rating: number;
  comment: string;
  patientName: { fa: string; en: string };
  createdAt: number;
}

export interface ReviewableVisit {
  appointmentId: string;
  dateKey: string;
  time: string;
}

const REVIEW_ERROR_KEYS = [
  "not_completed",
  "already_reviewed",
  "not_owner",
  "not_found",
  "invalid_rating",
  "invalid_comment",
  "generic",
] as const;

function Stars({ value, onSelect, size = "md" }: { value: number; onSelect?: (value: number) => void; size?: "sm" | "md" }) {
  const t = useTranslations("Reviews");
  const starClass = size === "sm" ? "h-4 w-4" : "h-6 w-6";
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role={onSelect ? "radiogroup" : undefined}
      aria-label={t("starsAria", { n: value })}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = n <= value;
        const star = <Star className={`${starClass} ${filled ? "fill-accent text-accent" : "text-muted"}`} />;
        return onSelect ? (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === value}
            aria-label={t("starsAria", { n })}
            onClick={() => onSelect(n)}
            className="rounded p-0.5 transition hover:scale-110"
          >
            {star}
          </button>
        ) : (
          <span key={n}>{star}</span>
        );
      })}
    </span>
  );
}

/**
 * The verified review form: stars + optional comment, anchored to
 * one of the patient's completed visits with this doctor. Used on
 * the doctor detail page and in "My appointments".
 */
export function ReviewForm({
  doctorId,
  visits,
  onSubmitted,
}: {
  doctorId: string;
  visits: ReviewableVisit[];
  onSubmitted?: () => void;
}) {
  const t = useTranslations("Reviews");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [appointmentId, setAppointmentId] = useState(visits[0]?.appointmentId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (rating === 0 || !appointmentId) return;
    setError(null);
    setDone(false);
    setBusy(true);
    try {
      const res = await fetch(`/api/doctors/${doctorId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointmentId, rating, comment }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        const key = (REVIEW_ERROR_KEYS as readonly string[]).includes(data?.error ?? "") ? (data?.error as string) : "generic";
        throw new Error(key);
      }
      setDone(true);
      setRating(0);
      setComment("");
      onSubmitted?.();
    } catch (err) {
      setError(t(`errors.${err instanceof Error ? err.message : "generic"}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 rounded-2xl border border-border bg-background p-4">
      <p className="flex items-center gap-1.5 text-sm font-extrabold">
        <BadgeCheck className="h-4 w-4 text-primary" />
        {t("rateVisit")} · {t("verified")}
      </p>
      {visits.length > 1 && (
        <div className="mt-3">
          <FieldLabel htmlFor="review-visit">{t("chooseVisit")}</FieldLabel>
          <select
            id="review-visit"
            value={appointmentId}
            onChange={(e) => setAppointmentId(e.target.value)}
            className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold"
          >
            {visits.map((v) => {
              const day = parseDateKey(v.dateKey);
              return (
                <option key={v.appointmentId} value={v.appointmentId}>
                  {day ? `${formatWeekday(day, loc)} — ${formatDate(day, loc)}` : v.dateKey} · {v.time}
                </option>
              );
            })}
          </select>
        </div>
      )}
      <div className="mt-3">
        <FieldLabel htmlFor="review-stars">{t("yourRating")}</FieldLabel>
        <div className="mt-1" id="review-stars">
          <Stars value={rating} onSelect={setRating} />
        </div>
      </div>
      <div className="mt-3">
        <FieldLabel htmlFor="review-comment">{t("comment")}</FieldLabel>
        <Textarea
          id="review-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t("commentPlaceholder")}
          rows={3}
        />
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {done && <p className="mt-2 text-sm font-bold text-primary">{t("done")}</p>}
      <Button className="mt-3" size="sm" disabled={busy || rating === 0} onClick={() => void submit()}>
        {busy ? t("submitting") : t("submit")}
      </Button>
    </div>
  );
}

export function DoctorReviewsSection({ doctorId }: { doctorId: string }) {
  const t = useTranslations("Reviews");
  const locale = useLocale();
  const loc = locale as "fa" | "en";
  const [average, setAverage] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reviewable, setReviewable] = useState<ReviewableVisit[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/doctors/${doctorId}/reviews`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        average: number | null;
        count: number;
        reviews: ReviewItem[];
        myReviewable: ReviewableVisit[];
      };
      setAverage(data.average);
      setCount(data.count);
      setReviews(data.reviews);
      setReviewable(data.myReviewable);
    } finally {
      setLoaded(true);
    }
  }, [doctorId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Rating distribution (1–5) from the loaded list — the bars only
  // ever reflect reviews this page fetched, never invented counts.
  const distribution = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: reviews.filter((r) => r.rating === stars).length,
  }));
  const listedTotal = reviews.length;

  return (
    <Card className="p-6">
      <h2 className="flex items-center gap-2 text-lg font-black">
        <MessageSquare className="h-5 w-5 text-primary" />
        {t("title")}
      </h2>
      <p className="mt-1.5 text-sm leading-6 text-muted">{t("subtitle")}</p>

      {loaded && average !== null && (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-3xl font-black">{average.toFixed(1)}</span>
            <Stars value={Math.round(average)} size="sm" />
          </div>
          <span className="text-sm font-semibold text-muted">
            {count} {t("count")}
          </span>
          {listedTotal > 0 && (
            <div className="w-full max-w-xs space-y-1">
              {distribution.map((row) => (
                <div key={row.stars} className="flex items-center gap-2 text-xs font-semibold text-muted">
                  <span className="w-6 shrink-0 text-end">{row.stars} ★</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                    <span
                      className="block h-full rounded-full bg-accent transition-all"
                      style={{ width: `${listedTotal === 0 ? 0 : (row.count / listedTotal) * 100}%` }}
                    />
                  </span>
                  <span className="w-6 shrink-0">{row.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {reviewable.length > 0 && <ReviewForm doctorId={doctorId} visits={reviewable} onSubmitted={() => void load()} />}

      <div className="mt-5 space-y-3">
        {!loaded ? (
          <p className="text-sm text-muted">…</p>
        ) : reviews.length === 0 ? (
          <EmptyState icon={<MessageSquare className="h-6 w-6" />} title={t("empty")} />
        ) : (
          reviews.map((review) => (
            <article key={review.id} className="rounded-2xl border border-border bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Stars value={review.rating} size="sm" />
                <Badge tone="muted">{t("verified")}</Badge>
              </div>
              <p className="mt-2 text-sm font-bold">
                {review.patientName.fa || review.patientName.en}
                <span className="ms-2 text-xs font-semibold text-muted">
                  {formatDate(new Date(review.createdAt), loc)}
                </span>
              </p>
              {review.comment && <p className="mt-1.5 text-sm leading-6">{review.comment}</p>}
            </article>
          ))
        )}
      </div>
    </Card>
  );
}
