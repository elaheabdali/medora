import { setRequestLocale } from "next-intl/server";
import { LoginForm } from "@/components/LoginForm";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export default async function LoginPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <>
      <SiteHeader />
      <main className="flex justify-center px-4 py-14">
        <LoginForm />
      </main>
      <SiteFooter />
    </>
  );
}
