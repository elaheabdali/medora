import { test as setup } from "@playwright/test";
import { DOCTOR_AUTH, PATIENT_AUTH, PHONES, SECRETARY_AUTH } from "./constants";

/**
 * Auth setup: sign each demo role in once through the one-click demo
 * login on /fa/login and persist the session cookies for the specs.
 * Runs once per E2E run (the "setup" project).
 */
async function loginAs(phone: string, statePath: string, expectedPanel: string) {
  setup(`login as ${phone}`, async ({ page }) => {
    await page.goto("/fa/login");
    await page.locator("button", { hasText: phone }).click();
    await page.waitForURL(new RegExp(`/fa${expectedPanel}$`), { timeout: 15_000 });
    await page.context().storageState({ path: statePath });
  });
}

loginAs(PHONES.patient, PATIENT_AUTH, "/panel/patient");
loginAs(PHONES.doctor, DOCTOR_AUTH, "/panel/doctor");
loginAs(PHONES.secretary, SECRETARY_AUTH, "/panel/clinic");
