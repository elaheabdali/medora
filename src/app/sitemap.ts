import type { MetadataRoute } from "next";
import { DOCTORS } from "@/lib/seed";
import { routing } from "@/i18n/routing";

/**
 * sitemap.xml (Phase 8): both locales of the public pages — home,
 * doctor discovery, login, terms and privacy — plus every doctor
 * detail page (14 doctors x 2 locales = 28 URLs, 36 in total).
 * Panels and API routes are intentionally absent.
 *
 * The base URL comes from NEXT_PUBLIC_SITE_URL (set it to the real
 * production domain in Vercel); otherwise it falls back to the
 * deployment's own VERCEL_URL, then localhost for local runs.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  const staticPaths = ["", "/doctors", "/login", "/terms", "/privacy"];
  const entries: MetadataRoute.Sitemap = [];
  for (const locale of routing.locales) {
    for (const path of staticPaths) {
      entries.push({ url: `${base}/${locale}${path}`, lastModified: new Date() });
    }
    for (const doctor of DOCTORS) {
      entries.push({ url: `${base}/${locale}/doctors/${doctor.id}`, lastModified: new Date() });
    }
  }
  return entries;
}
