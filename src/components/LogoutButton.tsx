"use client";

import { LogOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";

export function LogoutButton({ className = "" }: { className?: string }) {
  const t = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();

  async function onLogout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    router.push("/", { locale: locale as "fa" | "en" });
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={onLogout}
      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition hover:bg-surface-muted ${className}`}
    >
      <LogOut className="h-4 w-4" />
      {t("logout")}
    </button>
  );
}
