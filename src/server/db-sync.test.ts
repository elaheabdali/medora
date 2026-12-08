import { beforeEach, describe, expect, it, vi } from "vitest";
import { paymentIntentStore, type PaymentIntent } from "@/lib/payments";
import { findIntentByAuthority } from "./db-sync";

const { findUniqueMock, getPrismaMock } = vi.hoisted(() => ({
  findUniqueMock: vi.fn(),
  getPrismaMock: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  getPrisma: getPrismaMock,
  dbEnabled: () => true,
}));

/**
 * Intent read-through by authority (reproduces the stale-instance
 * half of the production bug).
 *
 * The in-memory intent store is a per-process cache: an instance that
 * hydrated before an intent was minted never sees it. The pay page,
 * the mock decision and the callback must therefore fall back to Neon
 * — the durable record — on a cache miss, instead of reporting the
 * authority as unknown. Before the fix findIntentByAuthority does not
 * exist and the lookups only consult the cache.
 */

function neonRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "pay-row-1",
    authority: "mock-row-authority",
    payUrl: "/fa/pay/mock-row-authority",
    provider: "mock",
    purpose: "visit_fee",
    refId: "appt-1",
    clinicId: "pars-clinic",
    payerUserId: "u_patient",
    amount: 280000n,
    locale: "fa",
    planId: null,
    quote: null,
    status: "initiated",
    gatewayRefId: null,
    createdAt: 1700000000000n,
    updatedAt: 1700000000000n,
    mockOutcome: null,
    ...overrides,
  };
}

beforeEach(() => {
  findUniqueMock.mockReset();
  getPrismaMock.mockReset();
  getPrismaMock.mockReturnValue({ paymentIntent: { findUnique: findUniqueMock } });
});

describe("findIntentByAuthority", () => {
  it("returns the cached intent without touching the database", async () => {
    const intent: PaymentIntent = {
      id: "pay-cached-1",
      authority: "mock-cached-authority",
      payUrl: "/fa/pay/mock-cached-authority",
      provider: "mock",
      purpose: "visit_fee",
      refId: "appt-1",
      clinicId: "pars-clinic",
      payerUserId: "u_patient",
      amount: 280000,
      locale: "fa",
      status: "initiated",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };
    paymentIntentStore.restore(intent);
    await expect(findIntentByAuthority("mock-cached-authority")).resolves.toMatchObject({
      id: "pay-cached-1",
      authority: "mock-cached-authority",
    });
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it("loads a missing intent from Neon and restores it into the cache", async () => {
    findUniqueMock.mockResolvedValueOnce(neonRow({ id: "pay-row-2", authority: "mock-neon-authority" }));
    const found = await findIntentByAuthority("mock-neon-authority");
    expect(found).toMatchObject({ id: "pay-row-2", authority: "mock-neon-authority", amount: 280000 });
    expect(findUniqueMock).toHaveBeenCalledWith({ where: { authority: "mock-neon-authority" } });
    // Restored: the second lookup is served from the cache.
    await expect(findIntentByAuthority("mock-neon-authority")).resolves.toMatchObject({ id: "pay-row-2" });
    expect(findUniqueMock).toHaveBeenCalledTimes(1);
    expect(paymentIntentStore.getByAuthority("mock-neon-authority")?.id).toBe("pay-row-2");
  });

  it("returns undefined when Neon has no such intent", async () => {
    findUniqueMock.mockResolvedValueOnce(null);
    await expect(findIntentByAuthority("mock-no-such-authority")).resolves.toBeUndefined();
  });

  it("returns undefined without a database instead of throwing", async () => {
    getPrismaMock.mockReturnValue(undefined);
    await expect(findIntentByAuthority("mock-no-db-authority")).resolves.toBeUndefined();
    expect(findUniqueMock).not.toHaveBeenCalled();
  });
});
