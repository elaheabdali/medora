import { HeartPulse } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { LocaleSwitcher } from "./LocaleSwitcher";
import { ThemeToggle } from "./ThemeToggle";

export function SiteHeader() {
  const t = useTranslations("Common");
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <Link href="/" className="flex items-center gap-2 font-extrabold text-lg">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <HeartPulse className="h-5 w-5" />
          </span>
          {t("brand")}
        </Link>
        <nav className="hidden items-center gap-6 text-sm font-semibold md:flex" aria-label={t("brand")}>
          <Link href="/doctors" className="transition hover:text-primary">
            {t("navDoctors")}
          </Link>
          <Link href="/#specialties" className="transition hover:text-primary">
            {t("navSpecialties")}
          </Link>
          <Link href="/#for-clinics" className="transition hover:text-primary">
            {t("navForClinics")}
          </Link>
        </nav>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <LocaleSwitcher />
        </div>
      </div>
    </header>
  );
}
