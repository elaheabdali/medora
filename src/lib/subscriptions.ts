import { BillingError, type PaymentLedger } from "./payments";
import type { LocalizedText } from "./types";

/**
 * Clinic subscriptions (Phase 6 — the SaaS layer), mirroring the
 * proven Qestino merchant-subscription design, adapted to clinics:
 *
 * - Plans are monthly, priced in integer Toman, and cap the number of
 *   ACTIVE doctors a clinic may have (null cap = unlimited). The cap
 *   only ever blocks ADDING a doctor — existing doctors are never
 *   removed or hidden when a clinic is at/over its cap (grandfathered),
 *   and an expired subscription never hides clinic data or blocks
 *   patient bookings; it blocks doctor adds and plan changes until
 *   renewed.
 * - A subscription period is the half-open interval
 *   [periodStart, periodEnd) of 30 days. Expiry is LAZY: nothing sweeps
 *   at midnight. `evaluateSubscription` is the single place a stored
 *   status changes after purchase, and it runs on every read (clinic
 *   panel, admin billing, doctor-add enforcement):
 *     · due + auto-renew → charged through the payments ledger
 *       (idempotency-keyed by the old period end, so a replayed
 *       evaluation can never charge twice) and the period extends
 *       from max(old period end, now);
 *     · due + no auto-renew → `past_due` inside a 3-day grace window,
 *       then `expired`.
 * - Plan changes are pro-rated (see proratePlanChange) inside the
 *   current period — the period itself does not move.
 */

export interface SubscriptionPlan {
  id: string;
  name: LocalizedText;
  /** Monthly price, integer Toman. */
  priceToman: number;
  /** Max ACTIVE doctors; null = unlimited. */
  doctorCap: number | null;
  active: boolean;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  { id: "starter", name: { fa: "آغازین", en: "Starter" }, priceToman: 490_000, doctorCap: 3, active: true },
  { id: "clinic", name: { fa: "کلینیک", en: "Clinic" }, priceToman: 1_490_000, doctorCap: 10, active: true },
  { id: "hospital", name: { fa: "بیمارستان", en: "Hospital" }, priceToman: 3_900_000, doctorCap: null, active: true },
];

export function getPlan(planId: string): SubscriptionPlan | undefined {
  return SUBSCRIPTION_PLANS.find((p) => p.id === planId);
}

export function listPlans(): SubscriptionPlan[] {
  return SUBSCRIPTION_PLANS.filter((p) => p.active);
}

export type SubscriptionStatus = "active" | "past_due" | "expired" | "cancelled";

export interface ClinicSubscription {
  id: string;
  clinicId: string;
  planId: string;
  status: SubscriptionStatus;
  /** ISO timestamps; the period is [periodStart, periodEnd). */
  periodStart: string;
  periodEnd: string;
  autoRenew: boolean;
  /** Full price of the current plan as last charged — the pro-rating basis. */
  lastPricePaid: number;
  /** Payment intent that created/last changed this subscription (idempotency guard). */
  lastIntentId?: string;
}

export const SUBSCRIPTION_PERIOD_DAYS = 30;
export const SUBSCRIPTION_GRACE_DAYS = 3;
const DAY_MS = 86_400_000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Whole UTC calendar days from `from` to `to` (negative when `to` is earlier). */
export function wholeDaysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.floor((b - a) / DAY_MS);
}

/** Whole days left in the current period at `now` (0 when the period is over). */
export function daysRemaining(sub: Pick<ClinicSubscription, "periodEnd">, now: Date): number {
  const ms = new Date(sub.periodEnd).getTime() - now.getTime();
  if (ms <= 0) return 0;
  return Math.ceil(ms / DAY_MS);
}

/* ------------------------------------------------------------------ */
/* Pro-rating (pure — the math is unit-tested directly)                */
/* ------------------------------------------------------------------ */

export interface ProrateResult {
  /** Credit for the unused part of the current period, integer Toman (floored). */
  unusedCredit: number;
  /** Net amount due now for the new plan, integer Toman. */
  charge: number;
  /** When the unused credit exceeds the new price: credited back, integer Toman. */
  excessCredit: number;
  remainingDays: number;
  totalDays: number;
}

/**
 * Pro-rating for a mid-period plan change (Qestino's formula):
 *
 *   unusedCredit = floor(lastPricePaid × remainingDays / totalDays)
 *   charge       = max(0, newPrice − unusedCredit)
 *   excessCredit = max(0, unusedCredit − newPrice)
 *
 * The single floor() on the credit is the one deterministic rounding
 * step — it is applied last, after the exact day ratio, so the same
 * inputs always produce the same integer Toman amounts. The period
 * itself does NOT move: a plan change swaps the plan inside the
 * current period, so periodEnd is unchanged, and the new plan's full
 * price becomes the pro-rating basis (lastPricePaid) for the rest of
 * the period.
 */
export function proratePlanChange(input: {
  lastPricePaid: number;
  periodStart: string;
  periodEnd: string;
  newPrice: number;
  now: Date;
}): ProrateResult {
  const start = new Date(input.periodStart);
  const end = new Date(input.periodEnd);
  const totalDays = Math.max(1, wholeDaysBetween(start, end));
  const remainingDays = Math.min(totalDays, Math.max(0, wholeDaysBetween(input.now, end)));
  const unusedCredit = Math.floor((input.lastPricePaid * remainingDays) / totalDays);
  return {
    unusedCredit,
    charge: Math.max(0, input.newPrice - unusedCredit),
    excessCredit: Math.max(0, unusedCredit - input.newPrice),
    remainingDays,
    totalDays,
  };
}

export interface PlanChangeQuote extends ProrateResult {
  plan: SubscriptionPlan;
  action: "current" | "change" | "purchase";
}

/** The quote for moving `sub` to `plan` at `now`, exactly as a confirmed change would price it. */
export function previewPlanChange(
  sub: ClinicSubscription | undefined,
  plan: SubscriptionPlan,
  now: Date,
): PlanChangeQuote {
  if (!sub || sub.status !== "active") {
    // No live subscription: a fresh purchase at full price.
    return {
      plan,
      action: "purchase",
      unusedCredit: 0,
      charge: plan.priceToman,
      excessCredit: 0,
      remainingDays: 0,
      totalDays: SUBSCRIPTION_PERIOD_DAYS,
    };
  }
  if (sub.planId === plan.id) {
    return { plan, action: "current", unusedCredit: 0, charge: 0, excessCredit: 0, remainingDays: 0, totalDays: SUBSCRIPTION_PERIOD_DAYS };
  }
  const quote = proratePlanChange({
    lastPricePaid: sub.lastPricePaid,
    periodStart: sub.periodStart,
    periodEnd: sub.periodEnd,
    newPrice: plan.priceToman,
    now,
  });
  return { plan, action: "change", ...quote };
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

export class SubscriptionStore {
  private byClinic = new Map<string, ClinicSubscription>();

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  get(clinicId: string): ClinicSubscription | undefined {
    const sub = this.byClinic.get(clinicId);
    return sub ? { ...sub } : undefined;
  }

  /** The stored record itself (internal mutation path for evaluate/apply). */
  private record(clinicId: string): ClinicSubscription | undefined {
    return this.byClinic.get(clinicId);
  }

  save(sub: ClinicSubscription): void {
    this.byClinic.set(sub.clinicId, sub);
    this.changed();
  }

  all(): ClinicSubscription[] {
    return [...this.byClinic.values()].map((s) => ({ ...s }));
  }

  /** Mutable access for the domain functions in this module only. */
  mutable(clinicId: string): ClinicSubscription | undefined {
    return this.record(clinicId);
  }
}

/* ------------------------------------------------------------------ */
/* Lazy evaluation: expiry + auto-renew                                */
/* ------------------------------------------------------------------ */

/**
 * Evaluate one clinic's subscription at `now` — the single place a
 * stored status changes after purchase. Returns the (possibly
 * renewed/expired) record, or undefined when the clinic has none.
 * Auto-renew charges through the payments ledger with an idempotency
 * key derived from the old period end: evaluating twice can never
 * charge twice.
 */
export function evaluateSubscription(
  store: SubscriptionStore,
  ledger: PaymentLedger,
  clinicId: string,
  now: Date = new Date(),
): ClinicSubscription | undefined {
  const sub = store.mutable(clinicId);
  if (!sub) return undefined;
  if (sub.status === "cancelled" || sub.status === "expired") return { ...sub };

  const endMs = new Date(sub.periodEnd).getTime();
  if (now.getTime() < endMs) {
    if (sub.status !== "active") {
      sub.status = "active";
      store.save(sub);
    }
    return { ...sub };
  }

  // The period is over.
  const plan = getPlan(sub.planId);
  if (sub.autoRenew && plan) {
    ledger.append({
      kind: "subscription",
      clinicId,
      refId: sub.id,
      amount: plan.priceToman,
      status: "succeeded",
      memo: "auto_renew",
      idempotencyKey: `sub-renew:${sub.id}:${sub.periodEnd}`,
      createdAt: now.getTime(),
    });
    const start = new Date(Math.max(endMs, now.getTime()));
    sub.periodStart = start.toISOString();
    sub.periodEnd = addDays(start, SUBSCRIPTION_PERIOD_DAYS).toISOString();
    sub.lastPricePaid = plan.priceToman;
    sub.status = "active";
    store.save(sub);
    return { ...sub };
  }

  sub.status = now.getTime() < endMs + SUBSCRIPTION_GRACE_DAYS * DAY_MS ? "past_due" : "expired";
  store.save(sub);
  return { ...sub };
}

/* ------------------------------------------------------------------ */
/* Applying purchases and plan changes                                 */
/* ------------------------------------------------------------------ */

/**
 * Apply a verified gateway purchase: start a fresh period for the
 * clinic on the bought plan. Idempotent per intent — a replayed
 * callback finds `lastIntentId` already stamped and changes nothing;
 * the ledger entry is keyed by the intent as a second layer.
 */
export function applySubscriptionPurchase(
  store: SubscriptionStore,
  ledger: PaymentLedger,
  input: {
    clinicId: string;
    planId: string;
    intentId: string;
    authority?: string;
    gatewayRef?: string;
    autoRenew: boolean;
  },
  now: Date = new Date(),
): ClinicSubscription {
  const plan = getPlan(input.planId);
  if (!plan) throw new BillingError("plan_not_found", `Unknown plan: ${input.planId}`);
  const existing = store.mutable(input.clinicId);
  if (existing && existing.lastIntentId === input.intentId) return { ...existing };
  const sub: ClinicSubscription = {
    id: existing?.id ?? `sub-${input.clinicId}`,
    clinicId: input.clinicId,
    planId: plan.id,
    status: "active",
    periodStart: now.toISOString(),
    periodEnd: addDays(now, SUBSCRIPTION_PERIOD_DAYS).toISOString(),
    autoRenew: existing?.autoRenew ?? input.autoRenew,
    lastPricePaid: plan.priceToman,
    lastIntentId: input.intentId,
  };
  store.save(sub);
  ledger.append({
    kind: "subscription",
    clinicId: input.clinicId,
    refId: sub.id,
    amount: plan.priceToman,
    status: "succeeded",
    authority: input.authority,
    gatewayRef: input.gatewayRef,
    idempotencyKey: `subscription:${input.intentId}`,
    createdAt: now.getTime(),
  });
  return { ...sub };
}

/**
 * Apply a plan change priced by `quote` (already paid via the gateway,
 * or zero-charge and applied immediately). The charge and the excess
 * credit are separate ledger entries; the credit is memo-marked so it
 * never counts as collected money.
 */
export function applyPlanChange(
  store: SubscriptionStore,
  ledger: PaymentLedger,
  clinicId: string,
  plan: SubscriptionPlan,
  quote: ProrateResult,
  keyPrefix: string,
  input: { intentId?: string; authority?: string; gatewayRef?: string } = {},
  now: Date = new Date(),
): ClinicSubscription {
  const sub = store.mutable(clinicId);
  if (!sub) throw new BillingError("no_subscription", `Clinic ${clinicId} has no subscription`);
  if (input.intentId && sub.lastIntentId === input.intentId) return { ...sub };
  if (quote.charge > 0) {
    ledger.append({
      kind: "subscription",
      clinicId,
      refId: sub.id,
      amount: quote.charge,
      status: "succeeded",
      memo: "plan_change",
      authority: input.authority,
      gatewayRef: input.gatewayRef,
      idempotencyKey: `${keyPrefix}:charge`,
      createdAt: now.getTime(),
    });
  }
  if (quote.excessCredit > 0) {
    ledger.append({
      kind: "subscription",
      clinicId,
      refId: sub.id,
      amount: quote.excessCredit,
      status: "succeeded",
      memo: "plan_change_credit",
      idempotencyKey: `${keyPrefix}:credit`,
      createdAt: now.getTime(),
    });
  }
  sub.planId = plan.id;
  sub.lastPricePaid = plan.priceToman;
  if (input.intentId) sub.lastIntentId = input.intentId;
  store.save(sub);
  return { ...sub };
}

/* ------------------------------------------------------------------ */
/* Doctor-cap enforcement                                              */
/* ------------------------------------------------------------------ */

/**
 * May this clinic add one more ACTIVE doctor right now? Evaluates the
 * subscription first (a due auto-renew subscription renews on this
 * touch, Qestino-style), then enforces: live subscription required,
 * then the plan cap against the current ACTIVE doctor count. Existing
 * doctors are grandfathered — being at/over the cap only blocks adds.
 */
export function assertCanAddDoctor(
  store: SubscriptionStore,
  ledger: PaymentLedger,
  clinicId: string,
  activeDoctorCount: number,
  now: Date = new Date(),
): ClinicSubscription {
  const sub = evaluateSubscription(store, ledger, clinicId, now);
  if (!sub || sub.status !== "active") {
    throw new BillingError("subscription_inactive", `Clinic ${clinicId} has no active subscription`);
  }
  const plan = getPlan(sub.planId);
  if (plan && plan.doctorCap !== null && activeDoctorCount >= plan.doctorCap) {
    throw new BillingError("plan_doctor_cap", `Plan ${plan.id} allows ${plan.doctorCap} doctors`);
  }
  return sub;
}

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

/**
 * Demo seed: Pars on Clinic (mid-period, auto-renew on), Sina on
 * Starter (active, no auto-renew), Mehr on Clinic with a period that
 * already ended without auto-renew — its `expired` status is derived
 * lazily on first read, exactly like a real lapsed subscription.
 * Dates derive from the seeding `now` so the demo never goes stale.
 */
export function seedSubscriptions(store: SubscriptionStore, now: Date = new Date()): void {
  const seedOne = (sub: ClinicSubscription) => {
    if (!store.get(sub.clinicId)) store.save(sub);
  };
  const parsPlan = getPlan("clinic");
  const sinaPlan = getPlan("starter");
  const mehrPlan = getPlan("clinic");
  if (parsPlan) {
    seedOne({
      id: "sub-pars-clinic",
      clinicId: "pars-clinic",
      planId: parsPlan.id,
      status: "active",
      periodStart: addDays(now, -10).toISOString(),
      periodEnd: addDays(now, SUBSCRIPTION_PERIOD_DAYS - 10).toISOString(),
      autoRenew: true,
      lastPricePaid: parsPlan.priceToman,
    });
  }
  if (sinaPlan) {
    seedOne({
      id: "sub-sina-clinic",
      clinicId: "sina-clinic",
      planId: sinaPlan.id,
      status: "active",
      periodStart: addDays(now, -5).toISOString(),
      periodEnd: addDays(now, SUBSCRIPTION_PERIOD_DAYS - 5).toISOString(),
      autoRenew: false,
      lastPricePaid: sinaPlan.priceToman,
    });
  }
  if (mehrPlan) {
    seedOne({
      id: "sub-mehr-clinic",
      clinicId: "mehr-clinic",
      planId: mehrPlan.id,
      status: "active",
      periodStart: addDays(now, -(SUBSCRIPTION_PERIOD_DAYS + 10)).toISOString(),
      periodEnd: addDays(now, -10).toISOString(),
      autoRenew: false,
      lastPricePaid: mehrPlan.priceToman,
    });
  }
}

const subscriptionsGlobal = globalThis as unknown as { __medoraSubscriptions?: SubscriptionStore };
export const subscriptionStore: SubscriptionStore = (subscriptionsGlobal.__medoraSubscriptions ??= new SubscriptionStore());

let singletonSeeded = false;

/** Idempotently seed the demo subscriptions into the singleton store. */
export function ensureSubscriptionSeed(now: Date = new Date()): void {
  if (singletonSeeded) return;
  singletonSeeded = true;
  seedSubscriptions(subscriptionStore, now);
}
