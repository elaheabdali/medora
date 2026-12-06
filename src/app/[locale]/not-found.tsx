import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { ButtonLink } from "@/components/ui/Button";

export default function NotFound() {
  const t = useTranslations("NotFound");
  return (
    <main className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
      <p className="text-6xl font-black text-primary">404</p>
      <h1 className="mt-4 text-2xl font-extrabold">{t("title")}</h1>
      <p className="mt-2 max-w-md text-muted">{t("subtitle")}</p>
      <ButtonLink href="/" className="mt-6">
        {t("home")}
      </ButtonLink>
      <span className="sr-only">
        <Link href="/doctors">doctors</Link>
      </span>
    </main>
  );
}
