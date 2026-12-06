/**
 * Payment provider abstraction (Phase 6, mirroring Qestino).
 *
 * Every gateway Medora talks to implements this one interface, so the
 * payment service never knows which gateway is behind it:
 *
 *   requestPayment → { authority, payUrl }   (send the payer to payUrl)
 *   verifyPayment  → { refId, status }       (called from the callback)
 *
 * Implementations:
 *  - MockProvider — an in-app simulated gateway for offline demos.
 *  - ZarinpalSandboxProvider — the real Zarinpal sandbox API; without
 *    a configured merchant id it fails with a typed PaymentError
 *    (`merchant_not_configured`), never a crash.
 *
 * Selection is by env: PAYMENT_PROVIDER=mock|zarinpal
 * (default: mock, so the demo always works offline).
 */

export interface RequestPaymentInput {
  /** Integer Toman (providers convert to their own unit internally). */
  amount: number;
  description: string;
  callbackUrl: string;
  metadata?: Record<string, string>;
}

export interface RequestPaymentResult {
  authority: string;
  payUrl: string;
}

export interface VerifyPaymentResult {
  refId: string;
  status: "verified";
}

export interface PaymentProvider {
  readonly name: string;
  requestPayment(input: RequestPaymentInput): Promise<RequestPaymentResult>;
  verifyPayment(input: { authority: string; amount: number }): Promise<VerifyPaymentResult>;
}

/** Typed gateway failure — services branch on this, never on raw fetch errors. */
export class PaymentError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
  }
}
