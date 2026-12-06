import { HeartPulse } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export function SiteFooter() {
  const t = useTranslations("Footer");
  const tc = useTranslations("Common");
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-3">
        <div>
          <p className="flex items-center gap-2 font-extrabold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <HeartPulse className="h-4 w-4" />
            </span>
            {tc("brand")}
          </p>
          <p className="mt-3 text-sm leading-6 text-muted">{t("about")}</p>
        </div>
        <nav aria-label={t("explore")} className="text-sm">
          <p className="font-bold">{t("explore")}</p>
          <ul className="mt-3 space-y-2 text-muted">
            <li>
              <Link href="/doctors" className="transition hover:text-primary">
                {tc("navDoctors")}
              </Link>
            </li>
            <li>
              <Link href="/#specialties" className="transition hover:text-primary">
                {tc("navSpecialties")}
              </Link>
            </li>
            <li>
              <Link href="/#for-clinics" className="transition hover:text-primary">
                {tc("navForClinics")}
              </Link>
            </li>
          </ul>
        </nav>
        <div className="text-sm">
          <p className="font-bold">{t("noteTitle")}</p>
          <p className="mt-3 leading-6 text-muted">{t("note")}</p>
        </div>
      </div>
      <div className="border-t border-border py-4 text-center text-xs text-muted">{t("rights")}</div>
    </footer>
  );
}
