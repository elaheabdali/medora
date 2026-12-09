import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appointmentStore, workingSlotsForDay } from "@/lib/booking";
import { dateKeyOf } from "@/lib/dates";
import { getDoctor } from "@/lib/seed";
import { paymentIntentStore, type PaymentIntent } from "@/lib/payments";
import { findIntentByAuthority, flushDbWrites, flushDbWritesStrict, initDb } from "./db-sync";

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

describe("flushDbWritesStrict", () => {
  // A persist failure is only a log line in the fire-and-forget path,
  // so these tests silence console.error for the expected failure.
  beforeAll(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  /** A model delegate: reads resolve empty, writes resolve — unless overridden. */
  function delegate(overrides: Record<string, unknown> = {}) {
    return {
      findMany: async () => [],
      findUnique: async () => null,
      upsert: async () => ({}),
      delete: async () => ({}),
      create: async () => ({}),
      update: async () => ({}),
      ...overrides,
    };
  }

  /**
   * A Prisma mock whose reads are empty but whose clinic upsert fails:
   * hydration succeeds (empty DB), the hooks are wired, and the
   * first-boot directory persist then fails — the exact shape of a
   * Neon outage during a write-through.
   */
  function failingPrismaMock() {
    const upsertReject = async () => {
      throw new Error("neon down");
    };
    return {
      clinic: delegate({ upsert: upsertReject }),
      doctor: delegate(),
      user: delegate(),
      appointment: delegate(),
      paymentIntent: delegate(),
      ledgerEntry: delegate(),
      clinicSubscription: delegate(),
      patientProfile: delegate(),
      medicalDocument: delegate(),
      prescription: delegate(),
      aiVisitSummary: delegate(),
      notification: delegate(),
      visitRoom: delegate(),
      chatMessage: delegate(),
      otpChallenge: delegate(),
      doctorReview: delegate(),
      waitlistEntry: delegate(),
    };
  }

  /** A future working day for Dr. Sara with a free first slot. */
  function nextWorkingSlot(): { dateKey: string; time: string } {
    const doctor = getDoctor("dr-sara-mohammadi");
    if (!doctor) throw new Error("seed doctor missing: dr-sara-mohammadi");
    for (let offset = 1; offset <= 14; offset++) {
      const day = new Date();
      day.setDate(day.getDate() + offset);
      const slots = workingSlotsForDay(doctor, day);
      if (slots.length > 0) return { dateKey: dateKeyOf(day), time: slots[0] };
    }
    throw new Error("no working day found");
  }

  it("throws when a persist queued during the flush fails", async () => {
    getPrismaMock.mockReturnValue(failingPrismaMock());
    await initDb();
    // The empty-DB first boot persisted the directory; its clinic
    // upsert failed, so the strict flush must surface it.
    await expect(flushDbWritesStrict()).rejects.toThrow("neon down");
  });

  it("resolves when the queued persists succeed, and old failures do not poison later flushes", async () => {
    // The directory failure above is already recorded; a later flush
    // must not re-throw it — only failures of its own window count.
    await expect(flushDbWritesStrict()).resolves.toBeUndefined();
    // A real persist through the wired store, with writes resolving.
    getPrismaMock.mockReturnValue(failingPrismaMock());
    const { dateKey, time } = nextWorkingSlot();
    appointmentStore.book({
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      dateKey,
      time,
      visitType: "in-person",
    });
    await expect(flushDbWritesStrict()).resolves.toBeUndefined();
    // The lenient flush never throws, even right after a failure.
    await expect(flushDbWrites()).resolves.toBeUndefined();
  });
});
