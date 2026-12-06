import { setRequestLocale } from "next-intl/server";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { VisitRoom } from "@/components/VisitRoom";
import { requireSession } from "@/server/guard";

/**
 * Telehealth visit room page (Phase 7).
 *
 * Any signed-in user reaches the page shell; WHO may actually enter
 * the room is decided server-side by the room APIs (only the
 * appointment's own patient and own doctor — the client component
 * renders the localised access error the API returns for everyone
 * else). Anonymous visitors are redirected to /login by the guard.
 */
export default async function VisitPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  await requireSession(locale);
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <VisitRoom appointmentId={id} />
      </main>
      <SiteFooter />
    </>
  );
}
