import { describe, expect, it } from "vitest";
import { PaymentIntentStore, PaymentLedger, clinicTotals } from "./payments";

/**
 * Phase 6 ledger tests: the ledger is append-only and idempotent by
 * key — the property the payment callback's "credit exactly once"
 * guarantee rests on — and clinic totals separate real collections
 * from internal plan-change credits.
 */

describe("PaymentLedger", () => {
  it("appending the same idempotency key twice records exactly one entry", () => {
    const ledger = new PaymentLedger();
    const input = {
      clinicId: "pars-clinic",
      kind: "visit_fee" as const,
      refId: "appt-1",
      patientId: "u_patient",
      amount: 300_000,
      status: "succeeded" as const,
      authority: "AUTH-1",
      idempotencyKey: "visit-fee:intent-1",
    };
    expect(ledger.append(input).created).toBe(true);
    expect(ledger.append(input).created).toBe(false);
    expect(ledger.listForClinic("pars-clinic")).toHaveLength(1);
    expect(ledger.succeededFor("visit_fee", "appt-1")).toHaveLength(1);
  });

  it("clinicTotals sums collections and refunds but excludes plan-change credits", () => {
    const ledger = new PaymentLedger();
    const base = { clinicId: "pars-clinic" };
    ledger.append({ ...base, kind: "visit_fee", refId: "a1", amount: 300_000, status: "succeeded", idempotencyKey: "k1" });
    ledger.append({ ...base, kind: "subscription", refId: "s1", amount: 1_490_000, status: "succeeded", idempotencyKey: "k2" });
    ledger.append({ ...base, kind: "refund", refId: "a1", amount: 300_000, status: "refunded", idempotencyKey: "k3" });
    ledger.append({ ...base, kind: "subscription", refId: "s1", amount: 500_000, status: "succeeded", memo: "plan_change_credit", idempotencyKey: "k4" });
    const totals = clinicTotals(ledger.all(), "pars-clinic");
    expect(totals.collected).toBe(1_790_000);
    expect(totals.refunded).toBe(300_000);
    expect(clinicTotals(ledger.all(), "sina-clinic")).toEqual({ collected: 0, refunded: 0 });
  });
});

describe("PaymentIntentStore", () => {
  it("creates, finds by authority, reuses an open intent and updates status", () => {
    const store = new PaymentIntentStore();
    const intent = store.create({
      provider: "mock",
      purpose: "visit_fee",
      refId: "appt-1",
      clinicId: "pars-clinic",
      payerUserId: "u_patient",
      amount: 300_000,
      locale: "en",
    });
    expect(intent.status).toBe("initiated");
    expect(store.getByAuthority("")).toBeUndefined(); // no authority yet
    store.update(intent, { authority: "AUTH-9", payUrl: "/en/pay/AUTH-9" });
    expect(store.getByAuthority("AUTH-9")?.id).toBe(intent.id);
    expect(store.findInitiated("visit_fee", "appt-1")?.id).toBe(intent.id);
    store.update(intent, { status: "failed" });
    expect(store.findInitiated("visit_fee", "appt-1")).toBeUndefined();
    store.update(intent, { status: "verified" });
    expect(store.getById(intent.id)?.status).toBe("verified");
  });
});
