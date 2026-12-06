import { MockProvider } from "./mock";
import type { PaymentProvider } from "./provider";
import { ZarinpalSandboxProvider } from "./zarinpal";

export { PaymentError, type PaymentProvider } from "./provider";
export { MockProvider } from "./mock";
export { ZarinpalSandboxProvider } from "./zarinpal";

/**
 * The active provider, selected by PAYMENT_PROVIDER env:
 *   "zarinpal" | "zarinpal-sandbox" → real Zarinpal sandbox API
 *   anything else                    → in-app mock gateway (default;
 *                                      the demo always works offline)
 * Singleton via globalThis so the mock provider's outcome map survives
 * hot reloads and is shared between the pay page, the decision route
 * and the callback (the same pattern Qestino uses).
 */
const globalForPayments = globalThis as unknown as { __medoraPaymentProvider?: PaymentProvider };

export function getPaymentProvider(): PaymentProvider {
  if (!globalForPayments.__medoraPaymentProvider) {
    const name = process.env.PAYMENT_PROVIDER;
    globalForPayments.__medoraPaymentProvider =
      name === "zarinpal" || name === "zarinpal-sandbox"
        ? new ZarinpalSandboxProvider(process.env.ZARINPAL_MERCHANT_ID)
        : new MockProvider();
  }
  return globalForPayments.__medoraPaymentProvider;
}

/** Test helper: swap the active provider (used by the unit tests). */
export function setPaymentProvider(provider: PaymentProvider): void {
  globalForPayments.__medoraPaymentProvider = provider;
}
