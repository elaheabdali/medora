import { expect, test } from "@playwright/test";
import { toJalaali } from "jalaali-js";
import {
  DOCTOR_AUTH,
  PATIENT_AUTH,
  SECRETARY_AUTH,
  SINA_HISTORY_APPOINTMENT_ID,
  VISIT_APPOINTMENT_ID,
} from "./constants";

/**
 * The Medora journey, in order, against one shared in-memory store:
 * discovery -> OTP login (setup) -> online booking -> mock payment ->
 * visit room (join, chat, doctor ends, doctor completes) -> patient
 * summary -> cross-tenant denial. Serial mode is required: each step
 * builds on the previous state.
 */
test.describe.configure({ mode: "serial" });

const SARA_ID = "dr-sara-mohammadi";

/** Persian digits for a Jalali day number, as the calendar renders it. */
function faDayNumber(day: number): string {
  return String(day).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}

test.describe("discovery and booking", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("discovery lists Dr. Sara and the detail page shows the booking calendar", async ({ page }) => {
    await page.goto("/fa/doctors");
    await expect(page.getByText("دکتر سارا محمدی").first()).toBeVisible();
    // The card's "view profile" button is the link to the detail page.
    const card = page.locator("article", { hasText: "دکتر سارا محمدی" }).first();
    await card.getByRole("link", { name: "مشاهده پروفایل" }).click();
    await expect(page).toHaveURL(new RegExp(`/fa/doctors/${SARA_ID}$`));
    await expect(page.getByText("رزرو نوبت")).toBeVisible();
  });

  test("patient books an online visit with Dr. Sara", async ({ page }) => {
    // Pick the first future day with a free slot (server truth, not UI
    // guessing): the calendar's day buttons are Jalali day numbers.
    const availability = await page.request.get(
      `/api/doctors/${SARA_ID}/availability?days=14`,
    );
    expect(availability.ok()).toBeTruthy();
    const body = (await availability.json()) as {
      days: { dateKey: string; free: number }[];
    };
    const target = body.days.find((d) => d.free > 0);
    expect(target, "a future day with a free slot exists").toBeTruthy();
    const [year, month, day] = target!.dateKey.split("-").map(Number);
    const jalali = toJalaali(year, month, day);

    await page.goto(`/fa/doctors/${SARA_ID}`);
    await expect(page.getByText("رزرو نوبت")).toBeVisible();

    // Online visit type (Dr. Sara offers both).
    await page.getByRole("button", { name: "آنلاین", exact: true }).click();
    // The day button (in-month days only — overflow days carry opacity-35).
    await page
      .locator("button:not(.opacity-35)", { hasText: new RegExp(`^${faDayNumber(jalali.jd)}$`) })
      .first()
      .click();
    // First free slot of the chosen day.
    const slot = page.locator("div.mt-2.flex.flex-wrap button:not([disabled])").first();
    await expect(slot).toBeVisible();
    await slot.click();

    await page.getByRole("button", { name: "تأیید رزرو", exact: true }).click();
    await expect(page.getByText("تأیید رزرو")).toBeVisible();
    await page.getByRole("button", { name: "تأیید و رزرو", exact: true }).click();
    await expect(page.getByText("نوبت شما با موفقیت ثبت شد.")).toBeVisible();
  });

  test("the freshly booked future visit still shows a join link in My appointments", async ({ page }) => {
    // The fresh booking is the only unpaid appointment, so its card is
    // unambiguous. Its room is not open yet (window "before") — but the
    // link must still be there: the fix hides it only once the room is
    // closed, never for a visit that has not happened yet.
    await page.goto("/fa/panel/patient");
    // Phase 11: the panel is tabbed — the list lives in the
    // appointments tab, not on the landing view.
    await page.getByRole("tab", { name: "نوبت‌های من" }).click();
    const card = page.locator("li", { hasText: "پرداخت حق ویزیت" }).first();
    await expect(card.getByRole("link", { name: "ورود به ویزیت" })).toBeVisible();
  });

  test("patient pays the visit fee through the mock gateway", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "نوبت‌های من" }).click();
    // The fresh booking is the only unpaid appointment.
    await page.getByRole("button", { name: "پرداخت حق ویزیت" }).first().click();
    await expect(page).toHaveURL(/\/fa\/pay\//);
    await expect(page.getByText("درگاه آزمایشی مدورا")).toBeVisible();
    await page.getByRole("button", { name: "پرداخت موفق", exact: true }).click();
    await expect(page).toHaveURL(/\/fa\/panel\/patient\?payment=success/);
    await expect(page.getByText("حق ویزیت شما با موفقیت پرداخت شد.")).toBeVisible();
  });
});

test.describe("visit room", () => {
  test("patient joins, doctor joins, chat flows, doctor ends and completes", async ({ browser }) => {
    const patientCtx = await browser.newContext({ storageState: PATIENT_AUTH });
    const doctorCtx = await browser.newContext({ storageState: DOCTOR_AUTH });
    const patientPage = await patientCtx.newPage();
    const doctorPage = await doctorCtx.newPage();
    try {
      const roomUrl = `/fa/visit/${VISIT_APPOINTMENT_ID}`;
      await patientPage.goto(roomUrl);
      await expect(patientPage.getByText("ویزیت آنلاین")).toBeVisible();
      await patientPage.getByRole("button", { name: "ورود به ویزیت", exact: true }).click();
      await expect(patientPage.getByText("در انتظار ورود طرف مقابل…")).toBeVisible();

      await doctorPage.goto(roomUrl);
      await doctorPage.getByRole("button", { name: "ورود به ویزیت", exact: true }).click();
      await expect(doctorPage.getByText("ویزیت در جریان است")).toBeVisible();
      await expect(patientPage.getByText("ویزیت در جریان است")).toBeVisible();

      // Chat: the patient's message reaches the doctor live.
      const chatText = "سلام، صدای من را می‌شنوید؟";
      await patientPage.getByPlaceholder("پیام خود را بنویسید…").fill(chatText);
      await patientPage.getByRole("button", { name: "ارسال", exact: true }).click();
      await expect(doctorPage.getByText(chatText)).toBeVisible();

      // Doctor ends the visit, then completes it without a prescription.
      await doctorPage.getByRole("button", { name: "پایان ویزیت", exact: true }).click();
      await expect(doctorPage.getByText("ویزیت پایان یافت")).toBeVisible();
      await doctorPage.getByRole("button", { name: "اتمام بدون نسخه", exact: true }).click();
      await expect(doctorPage.getByText("این ویزیت کامل شده است.")).toBeVisible();

      // The patient sees the ended room and the completed state.
      await patientPage.reload();
      await expect(patientPage.getByText("ویزیت پایان یافت")).toBeVisible();
      await expect(patientPage.getByText("این ویزیت کامل شده است.")).toBeVisible();
    } finally {
      await patientCtx.close();
      await doctorCtx.close();
    }
  });
});

test.describe("access control", () => {
  test.use({ storageState: SECRETARY_AUTH });

  test("a Pars secretary cannot check in a Sina Clinic appointment (403)", async ({ page }) => {
    const res = await page.request.post(
      `/api/clinic/appointments/${SINA_HISTORY_APPOINTMENT_ID}/check-in`,
    );
    expect(res.status()).toBe(403);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("tenant_access_denied");
  });
});

test.describe("role guard (patient)", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("a patient opening the doctor panel is sent to their own panel", async ({ page }) => {
    await page.goto("/fa/panel/doctor");
    await expect(page).toHaveURL(/\/fa\/panel\/patient$/);
    await expect(page.getByRole("heading", { name: "نمای کلی" })).toBeVisible();
  });
});
