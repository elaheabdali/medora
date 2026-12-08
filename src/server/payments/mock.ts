import { randomUUID } from "node:crypto";
import { paymentIntentStore } from "@/lib/payments";
import {
  PaymentError,
  type PaymentProvider,
  type RequestPaymentInput,
  type RequestPaymentResult,
  type VerifyPaymentResult,
} from "./provider";

/**
 * Mock payment provider — an in-app simulated gateway for offline
 * demos (mirrors Qestino's).
 *
 * requestPayment mints an authority and points the payer at the in-app
 * gateway page (/[locale]/pay/[authority]), where the payer explicitly
 * chooses "Pay successfully" or "Fail payment". That choice is
 * recorded here via setOutcome() (called by the mock-decision route)
 * and the page then redirects to the SAME callback URL a real gateway
 * would use, with Status=OK / Status=NOK and the amount — so the
 * callback, verify, amount-check and recovery code paths are identical
 * for both providers.
 *
 * verifyPayment only succeeds for authorities whose recorded outcome
 * is "success", and it re-checks the amount the gateway recorded at
 * request time against the amount the service asks to verify —
 * exactly like a real gateway refusing an unpaid or tampered
 * authority.
 */
export class MockProvider implements PaymentProvider {
  readonly name = "mock";
  private outcomes = new Map<string, "success" | "fail">();
  private amounts = new Map<string, number>();

  async requestPayment(input: RequestPaymentInput): Promise<RequestPaymentResult> {
    const authority = `mock-${randomUUID()}`;
    this.amounts.set(authority, input.amount);
    // The pay URL is relative to the app origin; the service passes
    // the locale through metadata so the simulated page is localised.
    const locale = input.metadata?.locale ?? "fa";
    return { authority, payUrl: `/${locale}/pay/${authority}` };
  }

  /**
   * Record the payer's explicit choice on the simulated gateway page.
   *
   * The in-memory maps are per-instance, but the authority may be
   * decided and verified on different serverless instances — so the
   * decision is also written onto the payment intent itself, which is
   * the durable record (persisted to Neon with the intent). An
   * authority unknown to both the maps and the intent store is still
   * rejected: the intent is the allow-list.
   */
  setOutcome(authority: string, outcome: "success" | "fail"): void {
    const intent = paymentIntentStore.getByAuthority(authority);
    if (!this.amounts.has(authority) && !intent) {
      throw new PaymentError("unknown_authority", `Unknown mock authority: ${authority}`);
    }
    this.outcomes.set(authority, outcome);
    if (intent && intent.mockOutcome !== outcome) {
      paymentIntentStore.update(intent, { mockOutcome: outcome });
    }
  }

  /**
   * The amount recorded for an authority at request time (the pay
   * page's truth). Falls back to the durable intent when this
   * instance never saw requestPayment — the intent carries the same
   * server-derived amount the gateway recorded.
   */
  amountFor(authority: string): number | undefined {
    return this.amounts.get(authority) ?? paymentIntentStore.getByAuthority(authority)?.amount;
  }

  async verifyPayment(input: { authority: string; amount: number }): Promise<VerifyPaymentResult> {
    // Durable fallbacks: this instance may never have seen
    // requestPayment / setOutcome for the authority — the payment
    // intent (hydrated from Neon) is the record of both.
    const intent = paymentIntentStore.getByAuthority(input.authority);
    const expected = this.amounts.get(input.authority) ?? intent?.amount;
    if (expected === undefined) {
      throw new PaymentError("unknown_authority", `Unknown mock authority: ${input.authority}`);
    }
    if (expected !== input.amount) {
      throw new PaymentError("amount_mismatch", `Mock amount mismatch for ${input.authority}`);
    }
    const outcome = this.outcomes.get(input.authority) ?? intent?.mockOutcome;
    if (outcome !== "success") {
      throw new PaymentError("payment_not_completed", `Mock payment was not completed successfully: ${input.authority}`);
    }
    return { refId: `mock-ref-${input.authority.slice(5, 13)}`, status: "verified" };
  }
}
