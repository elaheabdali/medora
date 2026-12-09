import { expect, test } from "@playwright/test";
import { PATIENT_AUTH } from "./constants";

/**
 * Phase 11 E2E: the tabbed patient panel. One worker, serial mode —
 * the mark-all-read test books and cancels its own appointment, and
 * the reviews test reads the review the phase10 spec created (files
 * run alphabetically, so phase10 runs first).
 */
test.describe.configure({ mode: "serial" });

const SARA_ID = "dr-sara-mohammadi";
const REVIEW_COMMENT = "ویزیت بسیار خوب و دقیق بود؛ همه‌چیز واضح توضیح داده شد.";

test.describe("tabbed patient panel", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("tabs switch sections and the active tab survives reload via ?tab=", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    // Dashboard is the default tab; the other sections are not mounted.
    await expect(page.getByRole("heading", { name: "سلامت شما در یک نگاه" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "نوبت‌های من" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "اعلان‌ها" })).toHaveCount(0);

    await page.getByRole("tab", { name: "اعلان‌ها" }).click();
    await expect(page).toHaveURL(/tab=notifications/);
    await expect(page.getByRole("heading", { name: "اعلان‌ها" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "سلامت شما در یک نگاه" })).toHaveCount(0);

    await page.getByRole("tab", { name: "تریاژ" }).click();
    await expect(page).toHaveURL(/tab=triage/);
    await expect(page.getByText("دستیار هوشمند مدورا")).toBeVisible();

    // Reload keeps the tab (URL state, not just local state).
    await page.reload();
    await expect(page).toHaveURL(/tab=triage/);
    await expect(page.getByText("دستیار هوشمند مدورا")).toBeVisible();

    await page.getByRole("tab", { name: "داشبورد" }).click();
    await expect(page.getByRole("heading", { name: "سلامت شما در یک نگاه" })).toBeVisible();
  });

  test("every tab shows its section", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "پرونده پزشکی" }).click();
    await expect(page.getByRole("heading", { name: "سوابق ویزیت" })).toBeVisible();
    await page.getByRole("tab", { name: "نظرات من" }).click();
    await expect(page.getByRole("heading", { name: "نظرات من" })).toBeVisible();
    await page.getByRole("tab", { name: "فهرست انتظار" }).click();
    await expect(page.getByRole("heading", { name: "فهرست انتظار من" })).toBeVisible();
    await page.getByRole("tab", { name: "پروفایل" }).click();
    await expect(page.getByRole("heading", { name: "پروفایل من" })).toBeVisible();
  });

  test("appointments filter: upcoming hides completed visits, past shows them", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "نوبت‌های من" }).click();
    const panel = page.getByRole("tabpanel");
    // Upcoming is the default: no completed-visit badge on screen.
    await expect(panel.getByText("کامل‌شده")).toHaveCount(0);
    // Past: the seeded completed visits appear.
    await page.getByRole("button", { name: /^گذشته ·/ }).click();
    await expect(panel.getByText("کامل‌شده").first()).toBeVisible();
    // Back to upcoming: completed visits are gone again.
    await page.getByRole("button", { name: /^آینده ·/ }).click();
    await expect(panel.getByText("کامل‌شده")).toHaveCount(0);
  });

  test("appointments filter survives reload via ?filter=", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "نوبت‌های من" }).click();
    const panel = page.getByRole("tabpanel");
    // Upcoming is the default: no completed-visit badge on screen.
    await expect(panel.getByText("کامل‌شده")).toHaveCount(0);
    await page.getByRole("button", { name: /^گذشته ·/ }).click();
    await expect(page).toHaveURL(/tab=appointments/);
    await expect(page).toHaveURL(/filter=past/);
    await expect(panel.getByText("کامل‌شده").first()).toBeVisible();
    // Reload restores the filter from the URL instead of resetting
    // to Upcoming.
    await page.reload();
    await expect(page).toHaveURL(/tab=appointments/);
    await expect(page).toHaveURL(/filter=past/);
    await expect(panel.getByText("کامل‌شده").first()).toBeVisible();
    await page.getByRole("button", { name: /^آینده ·/ }).click();
    await expect(page).toHaveURL(/filter=upcoming/);
    await expect(panel.getByText("کامل‌شده")).toHaveCount(0);
  });

  test("notifications filter counts agree with the API list", async ({ page }) => {
    const api = await page.request.get("/api/patient/notifications");
    expect(api.ok()).toBeTruthy();
    const body = (await api.json()) as { notifications: { read: boolean }[] };
    const total = body.notifications.length;
    const unread = body.notifications.filter((n) => !n.read).length;
    const read = total - unread;

    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "اعلان‌ها" }).click();
    const panel = page.getByRole("tabpanel");
    const rows = panel.locator("ul > li");

    await page.getByRole("button", { name: /^همه ·/ }).click();
    await expect(rows).toHaveCount(total);
    await page.getByRole("button", { name: /^خوانده‌نشده ·/ }).click();
    await expect(rows).toHaveCount(unread);
    await page.getByRole("button", { name: /^خوانده‌شده ·/ }).click();
    await expect(rows).toHaveCount(read);
  });

  test("mark all as read clears the unread filter", async ({ page }) => {
    // Guarantee at least one unread notification: book a visit
    // (its appointment_booked notification is unread), then cancel
    // it again in the finally block so the shared store is clean.
    const availability = await page.request.get(`/api/doctors/${SARA_ID}/availability?days=14`);
    expect(availability.ok()).toBeTruthy();
    const days = (await availability.json()) as { days: { dateKey: string; free: number }[] };
    const target = days.days.find((d) => d.free > 0);
    expect(target, "a future day with a free slot exists").toBeTruthy();
    const slotsRes = await page.request.get(`/api/doctors/${SARA_ID}/slots?date=${target!.dateKey}`);
    const slots = (await slotsRes.json()) as { slots: { time: string; available: boolean }[] };
    const slot = slots.slots.find((s) => s.available);
    expect(slot, "a free slot exists").toBeTruthy();

    const booked = await page.request.post("/api/appointments", {
      data: { doctorId: SARA_ID, date: target!.dateKey, time: slot!.time, visitType: "in-person" },
    });
    expect(booked.ok(), "booking for the notification").toBeTruthy();
    const bookingId = ((await booked.json()) as { appointment: { id: string } }).appointment.id;
    try {
      await page.goto("/fa/panel/patient");
      await page.getByRole("tab", { name: "اعلان‌ها" }).click();
      const panel = page.getByRole("tabpanel");
      await expect(page.getByRole("button", { name: "خواندن همه" })).toBeVisible();
      await page.getByRole("button", { name: "خواندن همه" }).click();
      // The button disappears once nothing is unread, and the
      // unread filter shows the empty state.
      await expect(page.getByRole("button", { name: "خواندن همه" })).toHaveCount(0);
      await page.getByRole("button", { name: /^خوانده‌نشده ·/ }).click();
      await expect(panel.locator("ul > li")).toHaveCount(0);
      await expect(panel.getByText("هنوز اعلانی ندارید")).toBeVisible();
    } finally {
      await page.request.post(`/api/appointments/${bookingId}/cancel`);
    }
  });

  test("dashboard 'view all' jumps to the notifications tab", async ({ page }) => {
    const api = await page.request.get("/api/patient/notifications");
    const body = (await api.json()) as { notifications: unknown[] };
    test.skip(body.notifications.length === 0, "no notifications to preview on the dashboard");
    await page.goto("/fa/panel/patient");
    await expect(page.getByText("آخرین اعلان‌ها")).toBeVisible();
    await page.getByRole("button", { name: "مشاهده همه" }).click();
    await expect(page).toHaveURL(/tab=notifications/);
    await expect(page.getByRole("heading", { name: "اعلان‌ها" })).toBeVisible();
  });

  test("notifications filter survives reload via ?filter=", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "اعلان‌ها" }).click();
    await page.getByRole("button", { name: /^خوانده‌نشده ·/ }).click();
    await expect(page).toHaveURL(/tab=notifications/);
    await expect(page).toHaveURL(/filter=unread/);
    // Reload restores the filter from the URL instead of resetting
    // to All — the pressed state of the filter button proves it.
    await page.reload();
    await expect(page).toHaveURL(/tab=notifications/);
    await expect(page).toHaveURL(/filter=unread/);
    await expect(page.getByRole("button", { name: /^خوانده‌نشده ·/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /^همه ·/ }).click();
    await expect(page).toHaveURL(/filter=all/);
  });

  test("my reviews tab lists the review from phase10", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "نظرات من" }).click();
    await expect(page.getByText(REVIEW_COMMENT)).toBeVisible();
    await expect(page.getByText("دکتر سارا محمدی").first()).toBeVisible();
  });
});
