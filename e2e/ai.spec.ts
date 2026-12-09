import { expect, test } from "@playwright/test";
import { toJalaali } from "jalaali-js";
import { DOCTOR_AUTH, PATIENT_AUTH } from "./constants";

/**
 * Phase 9 AI E2E: smart suggestions on /doctors, the patient triage
 * chat (happy path + red flag), and the doctor's AI visit summary
 * from completion to the patient record.
 *
 * Serial mode: the summary test books and completes its own
 * appointment with Dr. Sara, on a future day (never today), so it
 * cannot collide with the seeded imminent visit the journey spec
 * uses, or with the journey's own booking.
 */
test.describe.configure({ mode: "serial" });

const SARA_ID = "dr-sara-mohammadi";

/** Persian digits for a Jalali day number, as the calendar renders it. */
function faDayNumber(day: number): string {
  return String(day).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}

/** Today's date key in the clinic timezone (Asia/Tehran). */
function tehranTodayKey(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tehran" });
}

test.describe("smart suggestions", () => {
  test("ranks the dentist first for a toothache, with explainable reasons", async ({ page }) => {
    await page.goto("/fa/doctors");
    await expect(page.getByText("پیشنهاد هوشمند پزشک")).toBeVisible();
    // The symptom options arrive from the catalog API; selectOption
    // waits for the option to exist (options are never "visible").
    await page.selectOption("#ai-symptom", { label: "دندان‌درد" });
    await page.getByRole("button", { name: "پیدا کردن پزشک", exact: true }).click();
    await expect(page.getByText("دکتر امیر نادری").first()).toBeVisible();
    await expect(page.getByText("تخصص مطابق").first()).toBeVisible();
    await expect(page.getByText(/امتیاز تطابق:/).first()).toBeVisible();
  });
});

test.describe("triage chat", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("walks symptom → severity → duration to a specialty and doctors", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "تریاژ" }).click();
    await expect(page.getByText("دستیار هوشمند مدورا")).toBeVisible();
    await expect(page.getByText("این گفتگو تشخیص پزشکی نیست")).toBeVisible();

    await page.getByRole("button", { name: "دندان‌درد", exact: true }).click();
    await expect(page.getByText("شدت آن چقدر است؟")).toBeVisible();
    await page.getByRole("button", { name: "شدید", exact: true }).click();
    await expect(page.getByText("از کی این مشکل را دارید؟")).toBeVisible();
    await page.getByRole("button", { name: "چند روز است", exact: true }).click();

    await expect(page.getByText("دندان‌پزشکی").first()).toBeVisible();
    await expect(page.getByText("دکتر امیر نادری").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "رزرو نوبت" }).first()).toBeVisible();
  });

  test("a red-flag symptom shows emergency advice, never a booking", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "تریاژ" }).click();
    await page.getByRole("button", { name: "شروع دوباره", exact: true }).click();
    await page.getByLabel("علائم خود را بنویسید…").fill("درد قفسه سینه دارم");
    await page.getByRole("button", { name: "ارسال", exact: true }).click();
    await expect(page.getByText("وضعیت اورژانسی", { exact: true })).toBeVisible();
    await expect(page.getByText("اورژانس (۱۱۵)")).toBeVisible();
    await expect(page.getByRole("link", { name: "رزرو نوبت" })).toHaveCount(0);
  });

  test("a new symptom after an emergency alert resumes the normal flow", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    await page.getByRole("tab", { name: "تریاژ" }).click();
    await page.getByRole("button", { name: "شروع دوباره", exact: true }).click();
    // Emergency first: the ZWNJ spelling of chest pain.
    await page.getByLabel("علائم خود را بنویسید…").fill("درد قفسه‌ی سینه دارم");
    await page.getByRole("button", { name: "ارسال", exact: true }).click();
    await expect(page.getByText("وضعیت اورژانسی", { exact: true })).toBeVisible();
    // Then a routine symptom in the SAME conversation: it must be
    // evaluated on its own instead of staying stuck in emergency mode.
    // The earlier emergency banner stays visible in the history.
    await page.getByLabel("علائم خود را بنویسید…").fill("سردرد دارم");
    await page.getByRole("button", { name: "ارسال", exact: true }).click();
    await expect(page.getByText("شدت آن چقدر است؟")).toBeVisible();
    await page.getByRole("button", { name: "متوسط", exact: true }).click();
    await expect(page.getByText("از کی این مشکل را دارید؟")).toBeVisible();
    await page.getByRole("button", { name: "چند روز است", exact: true }).click();
    await expect(page.getByText("داخلی").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "رزرو نوبت" }).first()).toBeVisible();
  });
});

test.describe("AI visit summary", () => {
  test("doctor previews and saves a summary; the patient reads it in their record", async ({ browser }) => {
    const patientCtx = await browser.newContext({ storageState: PATIENT_AUTH });
    const doctorCtx = await browser.newContext({ storageState: DOCTOR_AUTH });
    const patientPage = await patientCtx.newPage();
    const doctorPage = await doctorCtx.newPage();
    try {
      // Book an online visit with Dr. Sara on a FUTURE day (not
      // today): the seeded imminent visit stays untouched, and the
      // booking lands in the doctor's "upcoming" queue alone.
      const availability = await patientPage.request.get(`/api/doctors/${SARA_ID}/availability?days=14`);
      expect(availability.ok()).toBeTruthy();
      const body = (await availability.json()) as { days: { dateKey: string; free: number }[] };
      const todayKey = tehranTodayKey();
      const target = body.days.find((d) => d.free > 0 && d.dateKey > todayKey);
      expect(target, "a future day with a free slot exists").toBeTruthy();
      const [year, month, day] = target!.dateKey.split("-").map(Number);
      const jalali = toJalaali(year, month, day);
      const [ty, tm, td] = todayKey.split("-").map(Number);
      const todayJalali = toJalaali(ty, tm, td);

      await patientPage.goto(`/fa/doctors/${SARA_ID}`);
      await expect(patientPage.getByText("رزرو نوبت")).toBeVisible();
      await patientPage.getByRole("button", { name: "آنلاین", exact: true }).click();
      if (jalali.jm !== todayJalali.jm || jalali.jy !== todayJalali.jy) {
        await patientPage.getByLabel("next month").click();
      }
      await patientPage
        .locator("button:not(.opacity-35)", { hasText: new RegExp(`^${faDayNumber(jalali.jd)}$`) })
        .first()
        .click();
      const slot = patientPage.locator("div.mt-2.flex.flex-wrap button:not([disabled])").first();
      await expect(slot).toBeVisible();
      await slot.click();
      await patientPage.getByRole("button", { name: "تأیید رزرو", exact: true }).click();
      await expect(patientPage.getByText("تأیید رزرو")).toBeVisible();
      await patientPage.getByRole("button", { name: "تأیید و رزرو", exact: true }).click();
      await expect(patientPage.getByText("نوبت شما با موفقیت ثبت شد.")).toBeVisible();

      // Doctor: the booking is alone in the upcoming queue.
      await doctorPage.goto("/fa/panel/doctor");
      const upcoming = doctorPage.locator("h2", { hasText: "نوبت‌های آینده" }).locator("..");
      await expect(upcoming.getByText("نگار کریمی").first()).toBeVisible();
      await upcoming.getByRole("button", { name: "اتمام ویزیت", exact: true }).first().click();

      await doctorPage.getByLabel("یادداشت ویزیت (فارسی)").fill("بیمار از تپش قلب شکایت دارد. فشار خون طبیعی است.");
      await doctorPage.getByLabel("یادداشت ویزیت (انگلیسی)").fill("Patient complains of palpitations. Blood pressure is normal.");
      await doctorPage.getByRole("button", { name: "ساخت خلاصه با هوش مصنوعی", exact: true }).click();
      await expect(doctorPage.getByText("خلاصه هوشمند ویزیت").first()).toBeVisible();
      await expect(doctorPage.getByText("بیمار از تپش قلب شکایت دارد").first()).toBeVisible();

      await doctorPage.getByRole("button", { name: "اتمام بدون نسخه", exact: true }).click();
      await expect(doctorPage.getByText("ویزیت کامل شد.")).toBeVisible();
      await expect(doctorPage.getByText("خلاصه هوشمند ویزیت ذخیره شد.")).toBeVisible();
      await expect(doctorPage.getByText("بیمار از تپش قلب شکایت دارد").first()).toBeVisible();

      // Patient: the summary is in the medical record next to the visit.
      await patientPage.goto("/fa/panel/patient");
      await patientPage.getByRole("tab", { name: "پرونده پزشکی" }).click();
      await expect(patientPage.getByRole("heading", { name: "سوابق ویزیت" })).toBeVisible();
      await expect(patientPage.getByText("بیمار از تپش قلب شکایت دارد").first()).toBeVisible();
      await expect(patientPage.getByText("خلاصه هوشمند ویزیت").first()).toBeVisible();
    } finally {
      await patientCtx.close();
      await doctorCtx.close();
    }
  });
});
