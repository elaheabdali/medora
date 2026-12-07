import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * Security headers (Phase 8), applied to every response (pages and API
 * routes alike) via Next's `headers()` — the middleware only handles
 * locale routing and must not own security policy.
 *
 * CSP notes — as tight as the app allows today:
 *  - script-src keeps 'unsafe-inline': the App Router streams inline
 *    bootstrap/RSC payloads, and nonce-based CSP needs per-request
 *    middleware wiring this app does not have yet. The trade-off is
 *    documented rather than hidden; every OTHER directive is locked
 *    down (no framing, form-action/base-uri pinned to self).
 *  - style-src allows 'unsafe-inline' (Tailwind/Motion inline styles)
 *    and fonts.googleapis.com (the font stylesheet); font files come
 *    from fonts.gstatic.com.
 *  - img-src allows data:/blob: for the medical-document upload
 *    previews; there are no remote images in this app.
 *  - connect-src 'self' covers the API and the notifications/room SSE
 *    streams (same origin).
 *  - Permissions-Policy deliberately ALLOWS camera/microphone for
 *    same-origin pages: the Phase 7 visit room's device check uses
 *    getUserMedia. Geolocation and payment stay disabled.
 *  - HSTS is included; browsers ignore it over plain http (local dev).
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(), payment=()",
  },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default withNextIntl(nextConfig);
