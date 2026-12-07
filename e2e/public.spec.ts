import { expect, test } from "@playwright/test";

/**
 * Public surface (Phase 8): landing, discovery, legal pages, robots,
 * sitemap and the branded 404 — no session needed.
 */
test("landing renders in both locales", async ({ page }) => {
  await page.goto("/fa");
  await expect(page.getByText("مدورا").first()).toBeVisible();
  await page.goto("/en");
  await expect(page.getByText("Medora").first()).toBeVisible();
});

test("doctor discovery lists the seeded doctors", async ({ page }) => {
  await page.goto("/fa/doctors");
  await expect(page.getByText("دکتر سارا محمدی").first()).toBeVisible();
  await expect(page.getByText("دکتر لیلا صادقی").first()).toBeVisible();
});

test("terms and privacy render with the demo disclaimer", async ({ page }) => {
  await page.goto("/fa/terms");
  await expect(page.getByText("شرایط استفاده")).toBeVisible();
  await expect(page.getByText(/پلتفرم نمایشی/)).toBeVisible();
  await page.goto("/en/privacy");
  await expect(page.getByText("Privacy Policy")).toBeVisible();
  await expect(page.getByText("Medora is a demonstration.").first()).toBeVisible();
});

test("robots.txt and sitemap.xml are served", async ({ page }) => {
  const robots = await page.request.get("/robots.txt");
  expect(robots.ok()).toBeTruthy();
  expect(await robots.text()).toContain("sitemap.xml");

  const sitemap = await page.request.get("/sitemap.xml");
  expect(sitemap.ok()).toBeTruthy();
  const xml = await sitemap.text();
  // 5 static pages + 14 doctor pages, in both locales = 38 URLs.
  expect(xml).toContain("/fa/doctors/dr-sara-mohammadi");
  expect(xml).toContain("/en/terms");
  expect((xml.match(/<loc>/g) ?? []).length).toBe(38);
});

test("an unknown page renders the branded localized 404", async ({ page }) => {
  await page.goto("/fa/no-such-page-xyz");
  await expect(page.getByText("صفحه پیدا نشد")).toBeVisible();
  await expect(page.getByText("404")).toBeVisible();
});

test("security headers are present on a page and on an API response", async ({ page }) => {
  const pageRes = await page.request.get("/fa");
  expect(pageRes.headers()["x-frame-options"]).toBe("DENY");
  expect(pageRes.headers()["x-content-type-options"]).toBe("nosniff");
  expect(pageRes.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(pageRes.headers()["strict-transport-security"]).toContain("max-age=63072000");

  const apiRes = await page.request.get("/api/doctors/dr-sara-mohammadi/slots?date=2027-01-01");
  expect(apiRes.headers()["x-frame-options"]).toBe("DENY");
  expect(apiRes.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
});
