/**
 * Payments domain (Phase 6 — visit fees + clinic subscriptions).
 *
 * Two stores live here, both in-memory and pinned to `globalThis`
 * (the Phase 5 pattern), both with a single write path:
 *
 * - PaymentIntentStore — one record per gateway trip. An intent is
 *   created server-side with a server-derived amount (never from
 *   client input), gets its gateway `authority` once the provider
 *   accepts the request, and ends `verified` or `failed`. The callback
 *   handler (server/payments-service) checks the stored status before
 *   doing anything: a replayed callback for an already-verified intent
 *   returns the stored outcome and settles NOTHING twice — that, plus
 *   the ledger's idempotency keys below, is what makes double-credit
 *   impossible.
 * - PaymentLedger — an append-only list of money events (visit fees,
 *   subscription charges, refunds). Entries are never edited or
 *   deleted; a correction is a new entry (a refund). `append` refuses
 *   a second entry with the same idempotency key, so any retried
 *   write — callback replay, renewed subscription evaluation — is a
 *   no-op at the ledger level even if a caller slips.
 *
 * All money is integer Toman, everywhere.
 */

export type BillingErrorCode =
  | "invalid_input"
  | "not_found"
  | "not_owner"
  | "forbidden"
  | "not_payable"
  | "already_paid"
  | "amount_mismatch"
  | "unknown_authority"
  | "plan_not_found"
  | "no_subscription"
  | "same_plan"
  | "subscription_inactive"
  | "plan_doctor_cap"
  | "merchant_not_configured"
  | "gateway_unreachable"
  | "gateway_request_failed"
  | "gateway_verify_failed"
  | "gateway_http_error"
  | "gateway_request_rejected"
  | "payment_not_completed";

export class BillingError extends Error {
  readonly code: BillingErrorCode;
  constructor(code: BillingErrorCode, message?: string) {
    super(message ?? code);
    this.name = "BillingError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Payment intents                                                     */
/* ------------------------------------------------------------------ */

export type PaymentPurpose = "visit_fee" | "subscription";
export type PaymentIntentStatus = "initiated" | "verified" | "failed";

/** A pro-rated plan-change quote captured at initiation time. */
export interface CapturedQuote {
  unusedCredit: number;
  charge: number;
  excessCredit: number;
  remainingDays: number;
  totalDays: number;
}

export interface PaymentIntent {
  id: string;
  /** Gateway authority token; "" until the provider accepts the request. */
  authority: string;
  /** Where the payer is sent; set together with the authority. */
  payUrl?: string;
  provider: string;
  purpose: PaymentPurpose;
  /** visit_fee → appointment id; subscription → clinic id. */
  refId: string;
  /** Tenant the money belongs to (the appointment's / subscription's clinic). */
  clinicId: string;
  payerUserId: string;
  /** Integer Toman, derived server-side at initiation. */
  amount: number;
  locale: string;
  /** Subscription intents: the plan being bought or changed to. */
  planId?: string;
  /** Subscription change intents: the quote shown before confirming. */
  quote?: CapturedQuote;
  status: PaymentIntentStatus;
  gatewayRefId?: string;
  /**
   * Mock provider only: the payer's explicit choice on the simulated
   * gateway page ("success" | "fail"). It is part of the payment
   * record — persisted to Neon with the intent — so any serverless
   * instance can verify the payment even though the mock provider's
   * in-memory maps live on only one instance.
   */
  mockOutcome?: "success" | "fail";
  createdAt: number;
  updatedAt: number;
}

let intentCounter = 0;

export class PaymentIntentStore {
  private intents: PaymentIntent[] = [];

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration path (Phase 8): load a row verbatim, exactly once per id. */
  restore(intent: PaymentIntent): void {
    if (!this.intents.some((i) => i.id === intent.id)) this.intents.push({ ...intent });
  }

  create(input: Omit<PaymentIntent, "id" | "authority" | "status" | "createdAt" | "updatedAt">, now: Date = new Date()): PaymentIntent {
    intentCounter += 1;
    const intent: PaymentIntent = {
      ...input,
      id: `pay-${now.getTime().toString(36)}-${intentCounter}`,
      authority: "",
      status: "initiated",
      createdAt: now.getTime(),
      updatedAt: now.getTime(),
    };
    this.intents.push(intent);
    this.changed();
    return intent;
  }

  getById(id: string): PaymentIntent | undefined {
    return this.intents.find((i) => i.id === id);
  }

  getByAuthority(authority: string): PaymentIntent | undefined {
    if (!authority) return undefined;
    return this.intents.find((i) => i.authority === authority);
  }

  /** The still-open intent for a reference (used to reuse a pending payment). */
  findInitiated(purpose: PaymentPurpose, refId: string): PaymentIntent | undefined {
    return this.intents.find((i) => i.purpose === purpose && i.refId === refId && i.status === "initiated");
  }

  /** All mutations flow through here so updatedAt is never forgotten. */
  update(intent: PaymentIntent, patch: Partial<PaymentIntent>, now: Date = new Date()): PaymentIntent {
    Object.assign(intent, patch, { updatedAt: now.getTime() });
    this.changed();
    return intent;
  }

  all(): PaymentIntent[] {
    return [...this.intents];
  }
}

/* ------------------------------------------------------------------ */
/* Append-only payments ledger                                         */
/* ------------------------------------------------------------------ */

export type LedgerKind = "visit_fee" | "subscription" | "refund";
export type LedgerEntryStatus = "succeeded" | "refunded";

export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  /** Tenant the money belongs to. */
  clinicId: string;
  /** Appointment id (visit_fee / refund) or subscription id (subscription). */
  refId: string;
  /** Visit fees and refunds: the patient who paid. */
  patientId?: string;
  /** Integer Toman, always positive; direction is carried by kind/status. */
  amount: number;
  status: LedgerEntryStatus;
  authority?: string;
  gatewayRef?: string;
  /**
   * Free-form marker for subscription entries that are not collections:
   * "plan_change_credit" is the unused-period credit granted on a
   * downgrade — recorded for transparency, excluded from collected
   * totals.
   */
  memo?: string;
  idempotencyKey: string;
  createdAt: number;
}

let ledgerCounter = 0;

export class PaymentLedger {
  private entries: LedgerEntry[] = [];

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration path (Phase 8): load a row verbatim, exactly once per id. */
  restore(entry: LedgerEntry): void {
    if (!this.entries.some((e) => e.id === entry.id)) this.entries.push({ ...entry });
  }

  /**
   * Append one entry. A second append with the same idempotency key
   * returns the existing entry with `created: false` and writes
   * nothing — the ledger-level half of the callback idempotency design.
   */
  append(input: Omit<LedgerEntry, "id" | "createdAt"> & { createdAt?: number }): { entry: LedgerEntry; created: boolean } {
    const existing = this.entries.find((e) => e.idempotencyKey === input.idempotencyKey);
    if (existing) return { entry: existing, created: false };
    ledgerCounter += 1;
    const entry: LedgerEntry = {
      ...input,
      id: `led-${Date.now().toString(36)}-${ledgerCounter}`,
      createdAt: input.createdAt ?? Date.now(),
    };
    this.entries.push(entry);
    this.changed();
    return { entry, created: true };
  }

  all(): LedgerEntry[] {
    return [...this.entries];
  }

  listForClinic(clinicId: string): LedgerEntry[] {
    return this.entries.filter((e) => e.clinicId === clinicId);
  }

  /** Succeeded entries for one reference (e.g. one appointment's fee). */
  succeededFor(kind: LedgerKind, refId: string): LedgerEntry[] {
    return this.entries.filter((e) => e.kind === kind && e.refId === refId && e.status === "succeeded");
  }
}

/**
 * Collected totals for one clinic: succeeded visit fees + succeeded
 * subscription charges (plan-change credits are not collections),
 * and refunds as their own figure.
 */
export function clinicTotals(entries: readonly LedgerEntry[], clinicId: string): { collected: number; refunded: number } {
  let collected = 0;
  let refunded = 0;
  for (const e of entries) {
    if (e.clinicId !== clinicId) continue;
    if (e.status === "refunded") {
      refunded += e.amount;
    } else if (e.kind === "visit_fee" || (e.kind === "subscription" && e.memo !== "plan_change_credit")) {
      collected += e.amount;
    }
  }
  return { collected, refunded };
}

/*
 * Process-wide singletons, pinned to `globalThis` so the RSC and
 * route-handler module layers share one instance per store (see the
 * note in lib/seed.ts). Prisma/Neon replaces them in Phase 8.
 */
const paymentsGlobal = globalThis as unknown as {
  __medoraPaymentIntents?: PaymentIntentStore;
  __medoraPaymentLedger?: PaymentLedger;
};
export const paymentIntentStore: PaymentIntentStore = (paymentsGlobal.__medoraPaymentIntents ??= new PaymentIntentStore());
export const paymentLedger: PaymentLedger = (paymentsGlobal.__medoraPaymentLedger ??= new PaymentLedger());
