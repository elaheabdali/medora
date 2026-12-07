/**
 * Root 404 (Phase 8): requests that never reach a locale (e.g. a
 * mistyped top-level path) land here instead of Next's bare page.
 * The locale 404 lives in src/app/[locale]/not-found.tsx.
 */
import Link from "next/link";
export default function RootNotFound() {
  return (
    <html lang="fa" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, background: "#fafaf7", color: "#1c1917" }}>
        <main style={{ maxWidth: 640, margin: "0 auto", padding: "96px 16px", textAlign: "center" }}>
          <p style={{ fontSize: 56, fontWeight: 900, color: "#0f766e", margin: 0 }}>404</p>
          <h1 style={{ fontSize: 24, marginTop: 16 }}>Page not found / صفحه پیدا نشد</h1>
          <p style={{ color: "#57534e" }}>
            The page you are looking for does not exist or has moved. / صفحه‌ای که دنبال آن بودید وجود ندارد یا
            جابه‌جا شده است.
          </p>
          <p style={{ marginTop: 24 }}>
            <Link href="/fa" style={{ color: "#0f766e", fontWeight: 700 }}>
              فارسی — بازگشت به خانه
            </Link>
            {" · "}
            <Link href="/en" style={{ color: "#0f766e", fontWeight: 700 }}>
              English — Back to home
            </Link>
          </p>
        </main>
      </body>
    </html>
  );
}
