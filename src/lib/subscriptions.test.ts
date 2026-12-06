import { describe, expect, it } from "vitest";
import { PaymentLedger } from "./payments";
import {
  SubscriptionStore,
  applyPlanChange,
  applySubscriptionPurchase,
  assertCanAddDoctor,
  evaluateSubscription,
  getPlan,
  previewPlanChange,
  proratePlanChange,
  seedSubscriptions,
  type ClinicSubscription,
  type SubscriptionPlan,
} from "./subscriptions";

/**
 * Phase 6 subscription engine tests: pro-rating math (Qestino formula),
 * lazy lifecycle derivation (auto-renew / past_due / expired) and the
 * doctor-cap enforcement. All stores are fresh instances — no shared
 * singleton state leaks between cases.
 */

const DAY = 86_400_000;
const T0 = Date.parse("2026-01-01T00:00:00.000Z");

function plan(id: string): SubscriptionPlan {
  const p = getPlan(id);
  if (!p) throw new Error(`plan missing: ${id}`);
  return p;
}

function makeSub(overrides: Partial<ClinicSubscription> = {}): ClinicSubscription {
  return {
    id: "sub-test",
    clinicId: "clinic-x",
    planId: "clinic",
    status: "active",
    periodStart: new Date(T0).toISOString(),
    periodEnd: new Date(T0 + 30 * DAY).toISOString(),
    autoRenew: false,
    lastPricePaid: 1_490_000,
    ...overrides,
  };
}

function prorate(sub: ClinicSubscription, newPrice: number, now: Date) {
  return proratePlanChange({
    lastPricePaid: sub.lastPricePaid,
    periodStart: sub.periodStart,
    periodEnd: sub.periodEnd,
    newPrice,
    now,
  });
}

describe("pro-rating (proratePlanChange)", () => {
  it("mid-period upgrade: credit for unused days, charge for the difference", () => {
    // 10 days into a 30-day Clinic period → 20 whole days remain.
    const quote = prorate(makeSub(), 3_900_000, new Date(T0 + 10 * DAY));
    expect(quote.totalDays).toBe(30);
    expect(quote.remainingDays).toBe(20);
    expect(quote.unusedCredit).toBe(993_333); // floor(1_490_000 * 20 / 30)
    expect(quote.charge).toBe(3_900_000 - 993_333);
    expect(quote.excessCredit).toBe(0);
  });

  it("mid-period downgrade: no charge, the excess becomes credit", () => {
    const quote = prorate(makeSub(), 490_000, new Date(T0 + 10 * DAY));
    expect(quote.unusedCredit).toBe(993_333);
    expect(quote.charge).toBe(0);
    expect(quote.excessCredit).toBe(993_333 - 490_000);
  });

  it("at the period end there is no credit left — full new price is due", () => {
    const quote = prorate(makeSub(), 3_900_000, new Date(T0 + 30 * DAY));
    expect(quote.remainingDays).toBe(0);
    expect(quote.unusedCredit).toBe(0);
    expect(quote.charge).toBe(3_900_000);
  });

  it("rounding is deterministic: floor on the credit, the charge absorbs the rest", () => {
    // 1 day remaining of 30, odd price: floor(101 * 1 / 30) = 3.
    const quote = prorate(makeSub({ lastPricePaid: 101 }), 490_000, new Date(T0 + 29 * DAY));
    expect(quote.unusedCredit).toBe(3);
    expect(quote.charge).toBe(490_000 - 3);
  });

  it("previewPlanChange prices a fresh purchase at full price and the current plan as 'current'", () => {
    expect(previewPlanChange(undefined, plan("clinic"), new Date(T0))).toMatchObject({ action: "purchase", charge: 1_490_000 });
    expect(previewPlanChange(makeSub(), plan("clinic"), new Date(T0))).toMatchObject({ action: "current", charge: 0 });
  });
});

describe("lazy lifecycle (evaluateSubscription)", () => {
  it("an active subscription inside its period is untouched", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    store.save(makeSub());
    const sub = evaluateSubscription(store, ledger, "clinic-x", new Date(T0 + 5 * DAY));
    expect(sub?.status).toBe("active");
    expect(ledger.all()).toHaveLength(0);
  });

  it("auto-renew: renews on first touch after the period end, charging exactly once", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    store.save(makeSub({ autoRenew: true }));
    const after = new Date(T0 + 40 * DAY); // 10 days past the end
    const sub = evaluateSubscription(store, ledger, "clinic-x", after);
    expect(sub?.status).toBe("active");
    expect(Date.parse(sub!.periodEnd)).toBeGreaterThan(after.getTime());
    const entries = ledger.listForClinic("clinic-x");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "subscription", status: "succeeded", amount: 1_490_000, memo: "auto_renew" });
    // Touching again must not charge twice.
    evaluateSubscription(store, ledger, "clinic-x", after);
    expect(ledger.listForClinic("clinic-x")).toHaveLength(1);
  });

  it("non-renewing: past_due inside the 3-day grace, expired after it", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    store.save(makeSub({ autoRenew: false }));
    expect(evaluateSubscription(store, ledger, "clinic-x", new Date(T0 + 31 * DAY))?.status).toBe("past_due");
    expect(evaluateSubscription(store, ledger, "clinic-x", new Date(T0 + 40 * DAY))?.status).toBe("expired");
    expect(evaluateSubscription(store, ledger, "clinic-x", new Date(T0 + 50 * DAY))?.status).toBe("expired");
    expect(ledger.all()).toHaveLength(0);
  });

  it("a cancelled subscription is never revived", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    store.save(makeSub({ status: "cancelled", autoRenew: true }));
    expect(evaluateSubscription(store, ledger, "clinic-x", new Date(T0 + 40 * DAY))?.status).toBe("cancelled");
    expect(ledger.all()).toHaveLength(0);
  });
});

describe("doctor-cap enforcement (assertCanAddDoctor)", () => {
  it("blocks at the cap, allows below it", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    seedSubscriptions(store, new Date(T0));
    const now = new Date(T0);
    // Sina is on Starter (cap 3) and active.
    expect(() => assertCanAddDoctor(store, ledger, "sina-clinic", 2, now)).not.toThrow();
    expect(() => assertCanAddDoctor(store, ledger, "sina-clinic", 3, now)).toThrowError(
      expect.objectContaining({ code: "plan_doctor_cap" }),
    );
    // Pars is on Clinic (cap 10).
    expect(() => assertCanAddDoctor(store, ledger, "pars-clinic", 10, now)).toThrowError(
      expect.objectContaining({ code: "plan_doctor_cap" }),
    );
    expect(() => assertCanAddDoctor(store, ledger, "pars-clinic", 9, now)).not.toThrow();
  });

  it("an expired subscription blocks with subscription_inactive (Mehr seed)", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    seedSubscriptions(store, new Date(T0));
    // Mehr's seeded period already ended and autoRenew is off.
    expect(evaluateSubscription(store, ledger, "mehr-clinic", new Date(T0))?.status).toBe("expired");
    expect(() => assertCanAddDoctor(store, ledger, "mehr-clinic", 0, new Date(T0))).toThrowError(
      expect.objectContaining({ code: "subscription_inactive" }),
    );
  });

  it("a clinic with no subscription at all blocks with subscription_inactive", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    expect(() => assertCanAddDoctor(store, ledger, "nowhere-clinic", 0, new Date(T0))).toThrowError(
      expect.objectContaining({ code: "subscription_inactive" }),
    );
  });
});

describe("applying paid changes", () => {
  it("applyPlanChange switches the plan, keeps the period, records the excess credit once", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    const sub = makeSub();
    store.save(sub);
    const now = new Date(T0 + 10 * DAY);
    const quote = prorate(sub, 490_000, now);
    const updated = applyPlanChange(store, ledger, "clinic-x", plan("starter"), quote, "test-change-1", { intentId: "intent-1" }, now);
    expect(updated.planId).toBe("starter");
    expect(updated.lastPricePaid).toBe(490_000);
    expect(updated.periodEnd).toBe(sub.periodEnd); // period unchanged
    const credits = ledger.listForClinic("clinic-x").filter((e) => e.memo === "plan_change_credit");
    expect(credits).toHaveLength(1);
    expect(credits[0].amount).toBe(quote.excessCredit);
    // Idempotent per intent: replaying changes nothing.
    applyPlanChange(store, ledger, "clinic-x", plan("starter"), quote, "test-change-1", { intentId: "intent-1" }, now);
    expect(ledger.listForClinic("clinic-x").filter((e) => e.memo === "plan_change_credit")).toHaveLength(1);
  });

  it("applySubscriptionPurchase starts a fresh period and is idempotent per intent", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    const now = new Date(T0 + 45 * DAY);
    const sub = applySubscriptionPurchase(
      store,
      ledger,
      { clinicId: "mehr-clinic", planId: "clinic", intentId: "intent-9", autoRenew: false },
      now,
    );
    expect(sub.status).toBe("active");
    expect(Date.parse(sub.periodEnd) - Date.parse(sub.periodStart)).toBe(30 * DAY);
    const again = applySubscriptionPurchase(
      store,
      ledger,
      { clinicId: "mehr-clinic", planId: "clinic", intentId: "intent-9", autoRenew: false },
      now,
    );
    expect(again.periodStart).toBe(sub.periodStart);
    expect(ledger.listForClinic("mehr-clinic").filter((e) => e.kind === "subscription")).toHaveLength(1);
  });
});
