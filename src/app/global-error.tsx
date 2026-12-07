"use client";

/**
 * Root global error boundary (Phase 8): renders when even the locale
 * layout fails. It must render its own <html>/<body> and cannot use
 * next-intl (the locale providers may be the thing that failed), so
 * the copy is bilingual inline.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="fa" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, background: "#fafaf7", color: "#1c1917" }}>
        <main style={{ maxWidth: 640, margin: "0 auto", padding: "96px 16px", textAlign: "center" }}>
          <p style={{ fontSize: 56, fontWeight: 900, color: "#0f766e", margin: 0 }}>Medora | مدورا</p>
          <h1 style={{ fontSize: 24, marginTop: 16 }}>Something went wrong / خطایی رخ داد</h1>
          <p style={{ color: "#57534e" }}>
            The page could not be loaded. Please try again. / صفحه بارگذاری نشد. لطفاً دوباره تلاش کنید.
          </p>
          <button
            onClick={reset}
            style={{
              marginTop: 24,
              padding: "10px 18px",
              borderRadius: 12,
              border: "none",
              background: "#0f766e",
              color: "#fff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Try again / تلاش دوباره
          </button>
        </main>
      </body>
    </html>
  );
}
