"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/Button";

/**
 * Branded localized error page (Phase 8): a failed route segment
 * renders the Medora chrome with a retry action instead of Next's
 * bare error screen. `reset` re-renders the failed segment.
 */
export default function LocaleError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("Error");
  return (
    <main className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
      <p className="text-6xl font-black text-primary">!</p>
      <h1 className="mt-4 text-2xl font-extrabold">{t("title")}</h1>
      <p className="mt-2 max-w-md text-muted">{t("subtitle")}</p>
      <div className="mt-6 flex gap-3">
        <Button onClick={reset}>{t("retry")}</Button>
        <Link
          href="/"
          className="inline-flex items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-bold"
        >
          {t("home")}
        </Link>
      </div>
    </main>
  );
}
