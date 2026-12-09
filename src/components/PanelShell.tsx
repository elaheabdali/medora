import { HeartPulse, LayoutDashboard, Search } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { roleHome } from "@/i18n/routing";
import type { User } from "@/lib/users";
import { LogoutButton } from "./LogoutButton";
import { ThemeToggle } from "./ThemeToggle";
import { Badge } from "./ui/Card";

/**
 * Shared panel chrome (Phase 2 shell): identity card with the signed-in
 * user's name, role and tenant (clinic), a minimal sidebar, and logout.
 * Full panel navigation arrives with the panel features in Phases 4–5.
 */
export async function PanelShell({
  user,
  locale,
  clinicName,
  children,
}: {
  user: User;
  locale: string;
  clinicName?: string;
  children: ReactNode;
}) {
  const t = await getTranslations("Panel");
  const tc = await getTranslations("Common");
  const loc = locale as "fa" | "en";

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <Link href="/" className="flex items-center gap-2 text-lg font-extrabold">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <HeartPulse className="h-5 w-5" />
            </span>
            {tc("brand")}
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 md:grid-cols-[260px_1fr]">
        <aside className="h-fit rounded-3xl border border-border bg-surface p-5">
          <p className="text-xs font-bold text-muted">{t("signedInAs")}</p>
          <p className="mt-1.5 text-base font-extrabold">{user.name[loc]}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge>{t(`roles.${user.role}`)}</Badge>
            <span dir="ltr" className="text-xs font-medium text-muted">
              {user.phone}
            </span>
          </div>
          {clinicName && (
            <p className="mt-3 text-sm text-muted">
              {t("clinic")}: <span className="font-bold text-foreground">{clinicName}</span>
            </p>
          )}
          <nav className="mt-5 space-y-1 border-t border-border pt-4 text-sm font-semibold">
            <Link
              href={roleHome[user.role]}
              className="flex items-center gap-2 rounded-xl bg-primary-muted px-3 py-2 text-primary"
            >
              <LayoutDashboard className="h-4 w-4" />
              {t("overview")}
            </Link>
            <Link
              href="/doctors"
              className="flex items-center gap-2 rounded-xl px-3 py-2 transition hover:bg-surface-muted"
            >
              <Search className="h-4 w-4" />
              {t("findDoctors")}
            </Link>
          </nav>
          <p className="mt-4 text-xs leading-6 text-muted">{t("shellNote")}</p>
        </aside>
        <main>{children}</main>
      </div>
    </div>
  );
}
