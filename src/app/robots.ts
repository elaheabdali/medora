import type { MetadataRoute } from "next";

/**
 * robots.txt (Phase 8): the demo is public and indexable; the API,
 * payment pages and panels are not content and stay out of crawlers.
 */
export default function robots(): MetadataRoute.Robots {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/pay/"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
