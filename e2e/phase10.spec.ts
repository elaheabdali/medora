import { expect, test, type Page } from "@playwright/test";
import { toJalaali } from "jalaali-js";
import { PATIENT_AUTH, SECRETARY_AUTH, SINA_HISTORY_APPOINTMENT_ID } from "./constants";

/**
 * Phase 10 E2E: verified reviews (happy path + rejection), waitlist
 * join + notify on cancellation, clinic analytics with real numbers,
 * and dark-mode toggle persisting across reload.
 *
 * Serial mode: the review test creates the one review for the seeded
 * completed visit, and the waitlist test fills a whole day for Dr.
 * Sara — later tests in this file depend on that order. A second demo
 * patient (09120000005, "Kian Ahmadi", in the user seed but not a
 * one-click demo account) is the waiter: one patient fills the day,
 * the other queues for it.
 */
test.describe.configure({ mode: "serial" });

const SARA_ID = "dr-sara-mohammadi";
const PEDRAM_ID = "dr-pedram-vali";
const PATIENT2_PHONE = "09120000005";
const REVIEW_COMMENT = "ویزیت بسیار خوب و دقیق بود؛ همه‌چیز واضح توضیح داده شد.";

/** Persian digits for a Jalali day number, as the calendar renders it. */
function faDayNumber(day: number): string {
  return String(day).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}

/** Today's date key in the clinic timezone (Asia/Tehran). */
function tehranTodayKey(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tehran" });
}

/**
 * Sign a phone in through the real demo OTP flow over the API
 * (request → demo code from the response → verify). The session
 * cookie lands in the page's context, so the page is authenticated.
 */
async function loginViaOtp(page: Page, phone: string) {
  const otpRes = await page.request.post("/api/auth/request-otp", { data: { phone } });
  expect(otpRes.ok(), `OTP request for ${phone}`).toBeTruthy();
  const otp = (await otpRes.json()) as { demoCode?: string };
  expect(otp.demoCode, "demo OTP code is returned").toBeTruthy();
  const verify = await page.request.post("/api/auth/verify-otp", { data: { phone, code: otp.demoCode } });
  expect(verify.ok(), `OTP verify for ${phone}`).toBeTruthy();
}

/** A future day for Dr. Sara with all 5 morning slots still free. */
async function findEmptyFutureDay(page: Page): Promise<{ dateKey: string; slots: string[] }> {
  const todayKey = tehranTodayKey();
  const availability = await page.request.get(`/api/doctors/${SARA_ID}/availability?days=28`);
  expect(availability.ok()).toBeTruthy();
  const body = (await availability.json()) as { days: { dateKey: string; total: number; free: number }[] };
  const target = body.days.find((d) => d.total === 5 && d.free === 5 && d.dateKey > todayKey);
  expect(target, "a future day with all 5 morning slots free exists").toBeTruthy();
  const slotsRes = await page.request.get(`/api/doctors/${SARA_ID}/slots?date=${target!.dateKey}`);
  expect(slotsRes.ok()).toBeTruthy();
  const slotsBody = (await slotsRes.json()) as { slots: { time: string; available: boolean }[] };
  const times = slotsBody.slots.filter((s) => s.available).map((s) => s.time);
  expect(times).toHaveLength(5);
  return { dateKey: target!.dateKey, slots: times };
}

test.describe("verified reviews", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("a patient rates a completed visit and it appears on the doctor page", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    // Phase 11: the panel is tabbed and the list defaults to
    // upcoming — the completed visit lives under the Past filter.
    await page.getByRole("tab", { name: "نوبت‌های من" }).click();
    await page.getByRole("button", { name: /^گذشته ·/ }).click();
    // The seeded completed visit with Dr. Sara is in "My appointments"
    // (the list is sorted by date, so the past history visit is the
    // first Sara card — the duplicate test below depends on it).
    const list = page.locator("h2", { hasText: "نوبت‌های من" }).locator("..");
    const card = list.locator("li", { hasText: "دکتر سارا محمدی" }).first();
    await expect(card.getByRole("button", { name: "به این ویزیت امتیاز بدهید" })).toBeVisible();
    await card.getByRole("button", { name: "به این ویزیت امتیاز بدهید" }).click();

    // Five stars (the fifth star button in the form), plus a comment.
    await page.locator("#review-stars button").nth(4).click();
    await page.locator("#review-comment").fill(REVIEW_COMMENT);
    await page.getByRole("button", { name: "ثبت نظر", exact: true }).click();
    // Success closes the inline form (the "done" note lives in the
    // form, so it unmounts with it); the lasting proof is that the
    // rate button is gone for this visit.
    await expect(card.getByRole("button", { name: "به این ویزیت امتیاز بدهید" })).toHaveCount(0);

    // The review is public on the doctor page, with the verified badge.
    await page.goto(`/fa/doctors/${SARA_ID}`);
    await expect(page.getByText(REVIEW_COMMENT)).toBeVisible();
    await expect(page.getByText("ویزیت تأییدشده").first()).toBeVisible();
    await expect(page.getByText("نظرهای بیماران")).toBeVisible();
  });

  test("header, summary and distribution agree after a review", async ({ page }) => {
    // The live 412-vs-413 bug: the header showed a seeded count while
    // the summary counted real rows. All three numbers must now come
    // from the same aggregate — one real review, average 5.
    const api = await page.request.get(`/api/doctors/${SARA_ID}/reviews`);
    expect(api.ok()).toBeTruthy();
    const body = (await api.json()) as { average: number | null; count: number; reviews: { rating: number }[] };
    expect(body.count).toBe(1);
    expect(body.average).toBe(5);
    expect(body.reviews).toHaveLength(1);

    await page.goto(`/fa/doctors/${SARA_ID}`);
    // Header (detail-page card): "5.0 (1 نظر)".
    const header = page.locator("h1").locator("..");
    await expect(header.getByText("(1 نظر)")).toBeVisible();
    // Summary block inside the reviews card: "1 نظر".
    const reviewsCard = page.locator("h2", { hasText: "نظرهای بیماران" }).locator("..");
    await expect(reviewsCard.getByText("1 نظر")).toBeVisible();
    // Distribution rows: five rows, the 5★ row counts 1, the rest 0.
    const rows = reviewsCard.locator(".max-w-xs > div");
    await expect(rows).toHaveCount(5);
    let total = 0;
    for (let i = 0; i < 5; i++) {
      const row = rows.nth(i);
      const stars = Number(((await row.locator("span").first().textContent()) ?? "").replace(/\D/g, ""));
      const count = Number(((await row.locator("span").last().textContent()) ?? "").trim());
      total += count;
      expect(count).toBe(stars === 5 ? 1 : 0);
    }
    expect(total).toBe(body.count);
  });

  test("a review for a visit that is not completed is rejected (409)", async ({ page }) => {
    // Book a fresh Sara slot (booked, not completed), review it, clean up.
    const { dateKey, slots } = await findEmptyFutureDay(page);
    const booked = await page.request.post("/api/appointments", {
      data: { doctorId: SARA_ID, date: dateKey, time: slots[0], visitType: "in-person" },
    });
    expect(booked.ok()).toBeTruthy();
    const appointment = ((await booked.json()) as { appointment: { id: string } }).appointment;
    try {
      const rejected = await page.request.post(`/api/doctors/${SARA_ID}/reviews`, {
        data: { appointmentId: appointment.id, rating: 5, comment: "too early" },
      });
      expect(rejected.status()).toBe(409);
      const body = (await rejected.json()) as { error?: string };
      expect(body.error).toBe("not_completed");
    } finally {
      await page.request.post(`/api/appointments/${appointment.id}/cancel`);
    }
  });

  test("the same completed visit cannot be reviewed twice (409)", async ({ page }) => {
    const duplicate = await page.request.post(`/api/doctors/${SARA_ID}/reviews`, {
      data: { appointmentId: "appt-seed-history-1", rating: 4, comment: "again" },
    });
    expect(duplicate.status()).toBe(409);
    const body = (await duplicate.json()) as { error?: string };
    expect(body.error).toBe("already_reviewed");
  });

  test("a review for another doctor's visit is rejected (404)", async ({ page }) => {
    // The seeded history visit is with Dr. Sara, not Dr. Pedram.
    const wrongDoctor = await page.request.post(`/api/doctors/${PEDRAM_ID}/reviews`, {
      data: { appointmentId: "appt-seed-history-1", rating: 5, comment: "wrong doctor" },
    });
    expect(wrongDoctor.status()).toBe(404);
  });
});

test.describe("waitlist", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("join a full day, get notified when a slot opens", async ({ page, browser }) => {
    // Patient 1 (this page) fills Dr. Sara's whole day.
    const { dateKey, slots } = await findEmptyFutureDay(page);
    const bookingIds: string[] = [];
    for (const time of slots) {
      const res = await page.request.post("/api/appointments", {
        data: { doctorId: SARA_ID, date: dateKey, time, visitType: "in-person" },
      });
      expect(res.ok(), `booking ${time} on ${dateKey}`).toBeTruthy();
      bookingIds.push(((await res.json()) as { appointment: { id: string } }).appointment.id);
    }

    // Patient 2 (a fresh context) joins the waitlist from the calendar.
    const ctx2 = await browser.newContext();
    const page2 = await ctx2.newPage();
    try {
      await loginViaOtp(page2, PATIENT2_PHONE);
      await page2.goto(`/fa/doctors/${SARA_ID}`);
      const [year, month, day] = dateKey.split("-").map(Number);
      const jalali = toJalaali(year, month, day);
      const [ty, tm, td] = tehranTodayKey().split("-").map(Number);
      const todayJalali = toJalaali(ty, tm, td);
      if (jalali.jm !== todayJalali.jm || jalali.jy !== todayJalali.jy) {
        await page2.getByLabel("next month").click();
      }
      await page2
        .locator("button:not(.opacity-35)", { hasText: new RegExp(`^${faDayNumber(jalali.jd)}$`) })
        .first()
        .click();
      await expect(page2.getByText("تکمیل ظرفیت")).toBeVisible();
      await page2.getByRole("button", { name: "عضویت در فهرست انتظار", exact: true }).click();
      await expect(page2.getByText("شما در فهرست انتظار هستید")).toBeVisible();

      // Joining twice must not duplicate: the API answers 409.
      const duplicate = await page2.request.post("/api/waitlist", {
        data: { doctorId: SARA_ID, dateKey },
      });
      expect(duplicate.status()).toBe(409);

      // Patient 1 cancels one booking → the slot opens.
      const cancelled = await page.request.post(`/api/appointments/${bookingIds[0]}/cancel`);
      expect(cancelled.ok()).toBeTruthy();

      // Patient 2 is notified (feed + panel) and can book the freed slot.
      const feed = await page2.request.get("/api/patient/notifications");
      expect(feed.ok()).toBeTruthy();
      const feedBody = (await feed.json()) as { notifications: { type: string }[] };
      expect(feedBody.notifications.some((n) => n.type === "waitlist_slot_open")).toBeTruthy();

      await page2.goto("/fa/panel/patient");
      // Phase 11: the panel is tabbed — the waitlist lives in its own tab.
      await page2.getByRole("tab", { name: "فهرست انتظار" }).click();
      await expect(page2.getByText("فهرست انتظار من")).toBeVisible();
      await expect(page2.getByText("نوبت باز شد — همین حالا رزرو کنید")).toBeVisible();
      await expect(page2.getByRole("link", { name: "رزرو نوبت" }).first()).toBeVisible();
    } finally {
      await ctx2.close();
    }
  });

  test("a patient who already holds a booking on a full day cannot join from the calendar", async ({ page }) => {
    // The live Dec 9 case: patient 1 already holds the day, so the
    // join button must be disabled with the reason — not a clickable
    // button whose only possible answer is a silent rejection.
    const { dateKey, slots } = await findEmptyFutureDay(page);
    const bookingIds: string[] = [];
    try {
      for (const time of slots) {
        const res = await page.request.post("/api/appointments", {
          data: { doctorId: SARA_ID, date: dateKey, time, visitType: "in-person" },
        });
        expect(res.ok(), `booking ${time} on ${dateKey}`).toBeTruthy();
        bookingIds.push(((await res.json()) as { appointment: { id: string } }).appointment.id);
      }

      // The API rejects the join outright.
      const rejected = await page.request.post("/api/waitlist", { data: { doctorId: SARA_ID, dateKey } });
      expect(rejected.status()).toBe(409);
      expect(((await rejected.json()) as { error?: string }).error).toBe("already_booked");

      // And the calendar shows the reason up front, with the button disabled.
      await page.goto(`/fa/doctors/${SARA_ID}`);
      const [year, month, day] = dateKey.split("-").map(Number);
      const jalali = toJalaali(year, month, day);
      const [ty, tm, td] = tehranTodayKey().split("-").map(Number);
      const todayJalali = toJalaali(ty, tm, td);
      if (jalali.jm !== todayJalali.jm || jalali.jy !== todayJalali.jy) {
        await page.getByLabel("next month").click();
      }
      await page
        .locator("button:not(.opacity-35)", { hasText: new RegExp(`^${faDayNumber(jalali.jd)}$`) })
        .first()
        .click();
      await expect(page.getByText("تکمیل ظرفیت")).toBeVisible();
      await expect(page.getByRole("button", { name: "عضویت در فهرست انتظار", exact: true })).toBeDisabled();
      await expect(page.getByText("شما برای این روز نوبت دارید.")).toBeVisible();

      // No entry was created by the attempt.
      const list = await page.request.get("/api/waitlist");
      expect(list.ok()).toBeTruthy();
      const entries = ((await list.json()) as { entries: unknown[] }).entries;
      expect(entries).toHaveLength(0);
    } finally {
      for (const id of bookingIds) {
        await page.request.post(`/api/appointments/${id}/cancel`);
      }
    }
  });

  test("a past day reports no future slot, and joining it is date_in_past", async ({ page }) => {
    // Deterministic half of the live Dec 9 case: the slots API must say
    // the day is over, and the join must fail with date_in_past — the
    // same branch a today-with-all-slots-past join hits server-side.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Tehran" });
    const slotsRes = await page.request.get(`/api/doctors/${SARA_ID}/slots?date=${yesterdayKey}`);
    expect(slotsRes.ok()).toBeTruthy();
    const slotsBody = (await slotsRes.json()) as { hasFutureSlot: boolean; slots: { time: string }[] };
    expect(slotsBody.hasFutureSlot).toBe(false);
    const rejected = await page.request.post("/api/waitlist", { data: { doctorId: SARA_ID, dateKey: yesterdayKey } });
    expect(rejected.status()).toBe(400);
    expect(((await rejected.json()) as { error?: string }).error).toBe("date_in_past");
    const list = await page.request.get("/api/waitlist");
    expect(list.ok()).toBeTruthy();
    expect(((await list.json()) as { entries: unknown[] }).entries).toHaveLength(0);
  });

  test("today, once its slots are all past, shows day-over instead of a waitlist button", async ({ page }) => {
    // The exact live Dec 9 scenario — but it only exists after the
    // day's last slot (11:00 Tehran for Dr. Sara), so the test skips
    // while today still has a future slot instead of asserting a
    // time-dependent state. The gating logic itself is covered
    // deterministically by the unit tests (dayAvailability +
    // join date_in_past) and by the past-day API test above.
    const todayKey = tehranTodayKey();
    const slotsRes = await page.request.get(`/api/doctors/${SARA_ID}/slots?date=${todayKey}`);
    expect(slotsRes.ok()).toBeTruthy();
    const slotsBody = (await slotsRes.json()) as { hasFutureSlot: boolean };
    test.skip(slotsBody.hasFutureSlot === true, "today still has future slots — the day is not over yet");
    await page.goto(`/fa/doctors/${SARA_ID}`);
    await expect(page.getByText("نوبت‌های این روز گذشته است.")).toBeVisible();
    await expect(page.getByRole("button", { name: "عضویت در فهرست انتظار", exact: true })).toHaveCount(0);
  });
});

test.describe("clinic analytics", () => {
  test.use({ storageState: SECRETARY_AUTH });

  test("the secretary sees real clinic numbers for the Pars clinic", async ({ page }) => {
    // The API numbers first: the seeded completed+paid Sara visit is
    // always in the Pars window, so the counts are never invented.
    const api = await page.request.get("/api/clinic/analytics?days=30");
    expect(api.ok()).toBeTruthy();
    const { analytics } = (await api.json()) as {
      analytics: { appointmentsTotal: number; completedVisits: number; paidVisits: number; fillRate: number | null };
    };
    expect(analytics.appointmentsTotal).toBeGreaterThanOrEqual(1);
    expect(analytics.completedVisits).toBeGreaterThanOrEqual(1);
    expect(analytics.paidVisits).toBeGreaterThanOrEqual(1);
    expect(analytics.fillRate).not.toBeNull();

    // And the panel renders them, with the window selector.
    await page.goto("/fa/panel/clinic");
    await expect(page.getByText("تحلیل عملکرد کلینیک")).toBeVisible();
    await expect(page.getByRole("button", { name: "۳۰ روز اخیر", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "۷ روز اخیر", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "۹۰ روز اخیر", exact: true })).toBeVisible();
    await expect(page.getByText("نرخ پر شدن نوبت‌ها")).toBeVisible();
    await expect(page.getByText("محبوب‌ترین پزشک‌ها")).toBeVisible();
    await expect(page.getByText("روند ۷ روز اخیر")).toBeVisible();
  });
});

test.describe("dark mode", () => {
  test("the header toggle switches theme and it persists across reload", async ({ page }) => {
    await page.goto("/fa");
    const html = page.locator("html");
    await expect(html).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "Dark mode" }).click();
    await expect(html).toHaveClass(/dark/);
    await page.reload();
    await expect(html).toHaveClass(/dark/);
    await page.getByRole("button", { name: "Light mode" }).click();
    await expect(html).not.toHaveClass(/dark/);
  });
});

test.describe("panel theme toggle", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("the panel header has the same theme toggle, and it persists", async ({ page }) => {
    await page.goto("/fa/panel/patient");
    const html = page.locator("html");
    await expect(html).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "Dark mode" }).click();
    await expect(html).toHaveClass(/dark/);
    await page.reload();
    await expect(html).toHaveClass(/dark/);
    await page.getByRole("button", { name: "Light mode" }).click();
    await expect(html).not.toHaveClass(/dark/);
  });
});

test.describe("dashboard upcoming count", () => {
  test("the demo visit seed is never listed and never counts as an upcoming appointment", async ({ page }) => {
    // The live Dec 9 case: the panel re-seeds the always-joinable
    // demo visit (appt-seed-visit, online, ~5 minutes ahead) on every
    // render, and the dashboard used to count it — a phantom third
    // upcoming appointment. The seed is a room fixture, not a booking
    // the patient made, so the appointments list never contains it
    // (either filter) and the badge must agree with the real upcoming
    // count from the same API list.
    await loginViaOtp(page, "09120000001");
    await page.goto("/fa/panel/patient");
    const api = await page.request.get("/api/appointments");
    expect(api.ok()).toBeTruthy();
    const body = (await api.json()) as {
      appointments: { id: string; date: string; time: string; status: string }[];
    };
    expect(body.appointments.some((a) => a.id === "appt-seed-visit")).toBe(false);
    const now = Date.now();
    const realUpcoming = body.appointments.filter((a) => {
      if (a.status !== "booked") return false;
      // Slot times are Tehran wall time (+03:30).
      return new Date(`${a.date}T${a.time}:00+03:30`).getTime() > now;
    });
    await page.goto("/fa/panel/patient");
    if (realUpcoming.length === 0) {
      await expect(page.getByText("هنوز نوبت پیش‌رویی ندارید.")).toBeVisible();
    } else {
      await expect(page.getByText(`${realUpcoming.length} نوبت پیش‌رو`)).toBeVisible();
    }
  });
});

test.describe("visit room closed state", () => {
  test.use({ storageState: PATIENT_AUTH });

  test("a completed visit's room page says the appointment is resolved, not that its time passed", async ({ page }) => {
    // The seeded completed online visit (Phase 4 history) is long past
    // its slot, but its room is closed because the visit is complete —
    // the page must say so, not claim the time ran out.
    await page.goto(`/fa/visit/${SINA_HISTORY_APPOINTMENT_ID}`);
    await expect(page.getByText("این ویزیت بسته شده است")).toBeVisible();
    await expect(
      page.getByText("این نوبت کامل یا لغو شده است، پس اتاق ویزیت آن بسته است."),
    ).toBeVisible();
    await expect(page.getByText("زمان این نوبت به پایان رسیده است")).toHaveCount(0);
  });
});
