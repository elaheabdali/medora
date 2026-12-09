import { appointmentStore, isPayableAppointment, type Appointment } from "@/lib/booking";
import { notifyPaymentEvent } from "@/lib/patient-seed";
import {
  BillingError,
  paymentIntentStore,
  paymentLedger,
  clinicTotals,
  type LedgerEntry,
  type PaymentIntent,
} from "@/lib/payments";
import { CLINICS, DOCTORS } from "@/lib/seed";
import { requireSecretaryClinicId } from "@/lib/staff";
import {
  applyPlanChange,
  applySubscriptionPurchase,
  ensureSubscriptionSeed,
  evaluateSubscription,
  getPlan,
  listPlans,
  previewPlanChange,
  subscriptionStore,
  type ClinicSubscription,
  type PlanChangeQuote,
} from "@/lib/subscriptions";
import type { User } from "@/lib/users";
import { getPaymentProvider, PaymentError } from "./payments";
import { findIntentByAuthority, flushDbWrites } from "./db-sync";

/**
 * Payment service (Phase 6) — every money movement goes through here;
 * routes stay thin. Mirrors the Qestino payment service's design:
 *
 * Idempotency (two layers, either of which alone would be enough):
 *  - A payment intent settles at most once: handleGatewayCallback
 *    returns the stored outcome for an already-verified (or failed)
 *    intent and performs NO side effects, so a replayed callback —
 *    payer refresh, gateway retry — can never double-credit.
 *  - Every ledger write carries a deterministic idempotency key
 *    derived from the domain event (visit-fee:<intentId>,
 *    refund:<appointmentId>, sub-renew:<subId>:<periodEnd>, …) and
 *    the ledger refuses duplicate keys.
 *
 * Amount integrity: an intent's amount is derived server-side at
 * initiation (the appointment's snapshotted fee, the plan price, the
 * captured pro-rated quote) and verified twice at callback time —
 * once against the callback's own Amount parameter when the gateway
 * sends one (a mismatch is rejected with `amount_mismatch` and
 * settles nothing), and once inside provider.verifyPayment against
 * the amount the gateway recorded at request time.
 *
 * Recovery: a failed/cancelled gateway trip marks the intent failed
 * and the appointment's payment `failed` — the appointment itself is
 * untouched and payable again with a fresh intent.
 */

/* ------------------------------------------------------------------ */
/* Visit-fee payments                                                  */
/* ------------------------------------------------------------------ */

export async function initiateVisitPayment(
  user: User,
  appointmentId: string,
  locale: string,
  origin: string,
): Promise<{ intent: PaymentIntent; payUrl: string }> {
  const appointment = appointmentStore.getById(appointmentId);
  if (!appointment) throw new BillingError("not_found", `Unknown appointment: ${appointmentId}`);
  if (appointment.patientId !== user.id) {
    throw new BillingError("not_owner", `Appointment ${appointmentId} belongs to another patient`);
  }
  if (appointment.status === "cancelled" || appointment.status === "completed") {
    throw new BillingError("not_payable", `Appointment ${appointmentId} is ${appointment.status}`);
  }
  if (appointment.paymentStatus === "paid") {
    throw new BillingError("already_paid", `Appointment ${appointmentId} is already paid`);
  }
  if (appointment.paymentStatus === "refunded") {
    throw new BillingError("not_payable", `Appointment ${appointmentId} was refunded`);
  }
  // A past slot can never be attended, so its fee is not payable —
  // the patient list hides the pay button for past slots (the same
  // isPayableAppointment rule), and the service enforces it for
  // direct API calls too. The specific codes above still win for
  // cancelled/completed/paid/refunded, so reaching this check with
  // an unpayable appointment can only mean its slot has passed.
  if (!isPayableAppointment(appointment)) {
    throw new BillingError("not_payable", `Appointment ${appointmentId} is in the past`);
  }

  // Reuse the open intent for this appointment (double click, payer
  // re-opening the pay page): one appointment, one in-flight trip.
  const open = paymentIntentStore.findInitiated("visit_fee", appointmentId);
  if (open && open.authority && open.payUrl) return { intent: open, payUrl: open.payUrl };

  const provider = getPaymentProvider();
  const intent = paymentIntentStore.create({
    provider: provider.name,
    purpose: "visit_fee",
    refId: appointment.id,
    clinicId: appointment.clinicId,
    payerUserId: user.id,
    amount: appointment.feeToman,
    locale,
  });
  const payUrl = await requestGateway(intent, origin, `Medora visit fee — appointment ${appointment.id}`);
  appointmentStore.markPaymentPending(appointment.id);
  return { intent, payUrl };
}

/** Ask the gateway for a payment page; on failure the intent dies and the error propagates. */
async function requestGateway(intent: PaymentIntent, origin: string, description: string): Promise<string> {
  const provider = getPaymentProvider();
  try {
    const result = await provider.requestPayment({
      amount: intent.amount,
      description,
      callbackUrl: `${origin}/api/payments/callback`,
      metadata: { locale: intent.locale, intentId: intent.id },
    });
    paymentIntentStore.update(intent, { authority: result.authority, payUrl: result.payUrl });
    // The pay URL is handed to the payer as soon as this returns, so
    // the intent row must already be durable in Neon: a pay page
    // served by a different serverless instance resolves the
    // authority from the database, and a fire-and-forget write that
    // has not landed yet would read as "unknown authority" there.
    await flushDbWrites();
    return result.payUrl;
  } catch (cause) {
    paymentIntentStore.update(intent, { status: "failed" });
    if (cause instanceof PaymentError) throw cause;
    throw new BillingError("gateway_request_failed", String(cause));
  }
}

/* ------------------------------------------------------------------ */
/* Gateway callback — the single entry point both providers return to  */
/* ------------------------------------------------------------------ */

export type CallbackOutcome =
  | { kind: "verified"; intent: PaymentIntent; alreadyVerified: boolean }
  | { kind: "failed"; intent: PaymentIntent };

export async function handleGatewayCallback(
  authority: string,
  statusParam: string,
  amountParam: number | null,
): Promise<CallbackOutcome> {
  // Read-through: the callback may land on a different serverless
  // instance than the one that minted the authority.
  const intent = await findIntentByAuthority(authority);
  if (!intent) throw new BillingError("unknown_authority", `No payment intent for authority ${authority}`);

  // Replay of a settled callback: return the stored outcome, settle
  // nothing, notify nobody. This is the double-credit guard.
  if (intent.status === "verified") return { kind: "verified", intent, alreadyVerified: true };
  if (intent.status === "failed") return { kind: "failed", intent };

  // Amount integrity, layer 1: a callback claiming a different amount
  // than the intent's server-derived amount is rejected outright —
  // the intent stays open for the genuine callback, nothing settles.
  if (amountParam !== null && amountParam !== intent.amount) {
    throw new BillingError(
      "amount_mismatch",
      `Callback amount ${amountParam} does not match intent amount ${intent.amount}`,
    );
  }

  // The payer cancelled or the gateway reported failure (Status=NOK).
  if (statusParam !== "OK") {
    failIntent(intent);
    return { kind: "failed", intent };
  }

  // Amount integrity, layer 2: the provider verifies against the
  // amount IT recorded at request time.
  let refId: string;
  try {
    const verified = await getPaymentProvider().verifyPayment({ authority, amount: intent.amount });
    refId = verified.refId;
  } catch {
    failIntent(intent);
    return { kind: "failed", intent };
  }

  paymentIntentStore.update(intent, { status: "verified", gatewayRefId: refId });
  settleVerifiedIntent(intent, refId);
  return { kind: "verified", intent, alreadyVerified: false };
}

function failIntent(intent: PaymentIntent): void {
  paymentIntentStore.update(intent, { status: "failed" });
  if (intent.purpose === "visit_fee") {
    appointmentStore.markPaymentFailed(intent.refId);
    const appointment = appointmentStore.getById(intent.refId);
    if (appointment) notifyPaymentEvent("payment_failed", appointment);
  }
}

function settleVerifiedIntent(intent: PaymentIntent, refId: string): void {
  if (intent.purpose === "visit_fee") {
    paymentLedger.append({
      kind: "visit_fee",
      clinicId: intent.clinicId,
      refId: intent.refId,
      patientId: intent.payerUserId,
      amount: intent.amount,
      status: "succeeded",
      authority: intent.authority,
      gatewayRef: refId,
      idempotencyKey: `visit-fee:${intent.id}`,
    });
    appointmentStore.markPaid(intent.refId);
    const appointment = appointmentStore.getById(intent.refId);
    if (appointment) notifyPaymentEvent("payment_succeeded", appointment);
    return;
  }

  // Subscription intents settle into the subscription store; both
  // apply functions are intent-idempotent and ledger-keyed.
  ensureSubscriptionSeed();
  const plan = getPlan(intent.planId ?? "");
  if (!plan) throw new BillingError("plan_not_found", `Unknown plan: ${intent.planId}`);
  if (intent.quote) {
    applyPlanChange(
      subscriptionStore,
      paymentLedger,
      intent.clinicId,
      plan,
      intent.quote,
      `subchange-intent:${intent.id}`,
      { intentId: intent.id, authority: intent.authority, gatewayRef: refId },
    );
  } else {
    applySubscriptionPurchase(subscriptionStore, paymentLedger, {
      clinicId: intent.clinicId,
      planId: plan.id,
      intentId: intent.id,
      authority: intent.authority,
      gatewayRef: refId,
      autoRenew: true,
    });
  }
}

/**
 * Refund a PAID appointment the patient just cancelled (called by the
 * cancel route after the engine committed the cancellation). The
 * store guards the transition (cancelled + paid only) and the ledger
 * entry is keyed by the appointment, so a retried cancel can never
 * refund twice.
 */
export function refundIfPaid(appointment: Appointment): LedgerEntry | undefined {
  if (appointment.paymentStatus !== "paid") return undefined;
  const updated = appointmentStore.markRefunded(appointment.id);
  if (!updated) return undefined;
  const { entry } = paymentLedger.append({
    kind: "refund",
    clinicId: appointment.clinicId,
    refId: appointment.id,
    patientId: appointment.patientId,
    amount: appointment.feeToman,
    status: "refunded",
    idempotencyKey: `refund:${appointment.id}`,
  });
  notifyPaymentEvent("payment_refunded", updated);
  return entry;
}

/* ------------------------------------------------------------------ */
/* Clinic subscriptions (secretary-facing)                             */
/* ------------------------------------------------------------------ */

export interface PresentedSubscription {
  id: string;
  clinicId: string;
  planId: string;
  planName: { fa: string; en: string };
  priceToman: number;
  doctorCap: number | null;
  status: ClinicSubscription["status"];
  periodStart: string;
  periodEnd: string;
  autoRenew: boolean;
  lastPricePaid: number;
  daysRemaining: number;
}

export function presentSubscription(sub: ClinicSubscription, now: Date = new Date()): PresentedSubscription {
  const plan = getPlan(sub.planId);
  const ms = new Date(sub.periodEnd).getTime() - now.getTime();
  return {
    id: sub.id,
    clinicId: sub.clinicId,
    planId: sub.planId,
    planName: plan?.name ?? { fa: sub.planId, en: sub.planId },
    priceToman: plan?.priceToman ?? 0,
    doctorCap: plan?.doctorCap ?? null,
    status: sub.status,
    periodStart: sub.periodStart,
    periodEnd: sub.periodEnd,
    autoRenew: sub.autoRenew,
    lastPricePaid: sub.lastPricePaid,
    daysRemaining: ms <= 0 ? 0 : Math.ceil(ms / 86_400_000),
  };
}

function activeDoctorsOf(clinicId: string): number {
  return DOCTORS.filter((d) => d.clinicId === clinicId && d.active !== false).length;
}

export interface SubscriptionOverview {
  clinicId: string;
  subscription: PresentedSubscription | null;
  quotes: PlanChangeQuote[];
  doctorsUsed: number;
}

/** The clinic panel's subscription view — evaluated lazily on read. */
export function getSubscriptionOverview(user: User, now: Date = new Date()): SubscriptionOverview {
  const clinicId = requireSecretaryClinicId(user);
  ensureSubscriptionSeed(now);
  const sub = evaluateSubscription(subscriptionStore, paymentLedger, clinicId, now);
  return {
    clinicId,
    subscription: sub ? presentSubscription(sub, now) : null,
    quotes: listPlans().map((plan) => previewPlanChange(sub, plan, now)),
    doctorsUsed: activeDoctorsOf(clinicId),
  };
}

/** The pro-rated quote for one target plan, exactly as confirming would price it. */
export function quotePlanChange(user: User, planId: string, now: Date = new Date()): PlanChangeQuote {
  const clinicId = requireSecretaryClinicId(user);
  const plan = getPlan(planId);
  if (!plan || !plan.active) throw new BillingError("plan_not_found", `Unknown plan: ${planId}`);
  ensureSubscriptionSeed(now);
  const sub = evaluateSubscription(subscriptionStore, paymentLedger, clinicId, now);
  if (sub && sub.status === "active" && sub.planId === plan.id) {
    throw new BillingError("same_plan", `Clinic ${clinicId} is already on plan ${planId}`);
  }
  return previewPlanChange(sub, plan, now);
}

let changeCounter = 0;

export type ChangeResult =
  | { kind: "redirect"; payUrl: string; intent: PaymentIntent; quote: PlanChangeQuote }
  | { kind: "applied"; quote: PlanChangeQuote; subscription: ClinicSubscription };

/**
 * Subscribe (no live subscription → full-price purchase) or change
 * plan (live subscription → pro-rated quote captured on the intent).
 * A zero-charge change never reaches the gateway: it is applied
 * immediately, Qestino-style. The quote applied at callback time is
 * the one captured here — never recomputed — so the clinic pays
 * exactly what the confirmation showed.
 */
export async function changeOrSubscribe(
  user: User,
  planId: string,
  locale: string,
  origin: string,
  now: Date = new Date(),
): Promise<ChangeResult> {
  const clinicId = requireSecretaryClinicId(user);
  const plan = getPlan(planId);
  if (!plan || !plan.active) throw new BillingError("plan_not_found", `Unknown plan: ${planId}`);
  ensureSubscriptionSeed(now);
  const sub = evaluateSubscription(subscriptionStore, paymentLedger, clinicId, now);
  const active = sub && sub.status === "active" ? sub : undefined;
  if (active && active.planId === plan.id) {
    throw new BillingError("same_plan", `Clinic ${clinicId} is already on plan ${planId}`);
  }
  const quote = previewPlanChange(active, plan, now);

  if (quote.charge === 0 && active) {
    changeCounter += 1;
    const updated = applyPlanChange(
      subscriptionStore,
      paymentLedger,
      clinicId,
      plan,
      quote,
      `subchange:${clinicId}:${changeCounter}`,
      {},
      now,
    );
    return { kind: "applied", quote, subscription: updated };
  }

  const provider = getPaymentProvider();
  const intent = paymentIntentStore.create(
    {
      provider: provider.name,
      purpose: "subscription",
      refId: clinicId,
      clinicId,
      payerUserId: user.id,
      amount: quote.charge,
      locale,
      planId: plan.id,
      quote:
        quote.action === "change"
          ? {
              unusedCredit: quote.unusedCredit,
              charge: quote.charge,
              excessCredit: quote.excessCredit,
              remainingDays: quote.remainingDays,
              totalDays: quote.totalDays,
            }
          : undefined,
    },
    now,
  );
  const payUrl = await requestGateway(intent, origin, `Medora subscription — ${plan.name.en} for clinic ${clinicId}`);
  return { kind: "redirect", payUrl, intent, quote };
}

/** Toggle auto-renew on the clinic's own subscription. */
export function setSubscriptionAutoRenew(user: User, autoRenew: boolean, now: Date = new Date()): ClinicSubscription {
  const clinicId = requireSecretaryClinicId(user);
  ensureSubscriptionSeed(now);
  const sub = evaluateSubscription(subscriptionStore, paymentLedger, clinicId, now);
  if (!sub) throw new BillingError("no_subscription", `Clinic ${clinicId} has no subscription`);
  const updated = { ...sub, autoRenew };
  subscriptionStore.save(updated);
  return updated;
}

/* ------------------------------------------------------------------ */
/* Platform admin billing (read-only)                                  */
/* ------------------------------------------------------------------ */

export interface AdminClinicBilling {
  clinicId: string;
  clinicName: { fa: string; en: string };
  planId: string | null;
  planName: { fa: string; en: string } | null;
  status: ClinicSubscription["status"] | null;
  periodEnd: string | null;
  autoRenew: boolean;
  doctorsUsed: number;
  doctorCap: number | null;
  collected: number;
  refunded: number;
}

export interface AdminPaymentRow extends LedgerEntry {
  clinicName: { fa: string; en: string };
}

/**
 * Everything the admin billing view shows. Reading through here
 * evaluates every clinic's subscription (the lazy pattern: a due
 * auto-renew clinic renews on this touch, a lapsed one flips to
 * past_due/expired) — reads never mutate anything else, and the admin
 * has no write path in this phase.
 */
export function getAdminBilling(now: Date = new Date()): { clinics: AdminClinicBilling[]; payments: AdminPaymentRow[] } {
  ensureSubscriptionSeed(now);
  const entries = paymentLedger.all();
  const clinics = CLINICS.map((clinic) => {
    const sub = evaluateSubscription(subscriptionStore, paymentLedger, clinic.id, now);
    const plan = sub ? getPlan(sub.planId) : undefined;
    const totals = clinicTotals(entries, clinic.id);
    return {
      clinicId: clinic.id,
      clinicName: clinic.name,
      planId: sub?.planId ?? null,
      planName: plan?.name ?? null,
      status: sub?.status ?? null,
      periodEnd: sub?.periodEnd ?? null,
      autoRenew: sub?.autoRenew ?? false,
      doctorsUsed: activeDoctorsOf(clinic.id),
      doctorCap: plan?.doctorCap ?? null,
      collected: totals.collected,
      refunded: totals.refunded,
    };
  });
  const payments = [...entries]
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    .slice(0, 50)
    .map((e) => ({
      ...e,
      clinicName: CLINICS.find((c) => c.id === e.clinicId)?.name ?? { fa: e.clinicId, en: e.clinicId },
    }));
  return { clinics, payments };
}
