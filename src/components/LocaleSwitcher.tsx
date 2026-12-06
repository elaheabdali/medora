"use client";

import { Globe } from "lucide-react";
import { useLocale } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";

/** Switches fa <-> en while keeping the current path and query string. */
export function LocaleSwitcher() {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const next = locale === "fa" ? "en" : "fa";
  return (
    <button
      type="button"
      onClick={() => router.replace(pathname, { locale: next })}
      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-bold transition hover:border-primary"
      aria-label={locale === "fa" ? "Switch to English" : "تغییر به فارسی"}
    >
      <Globe className="h-4 w-4 text-primary" />
      {locale === "fa" ? "EN" : "فا"}
    </button>
  );
}
