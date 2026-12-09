import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppointmentStore, appointmentStore, getDaySlots, workingSlotsForDay } from "@/lib/booking";
import { dateKeyOf, parseDateKey } from "@/lib/dates";
import { notificationStore, upcomingAppointments } from "@/lib/patient";
import { getDoctor } from "@/lib/seed";
import { paymentIntentStore, type PaymentIntent } from "@/lib/payments";
import {
  findIntentByAuthority,
  flushDbWrites,
  flushDbWritesStrict,
  initDb,
  isSlotTakenPersistError,
  refreshAppointmentsForDoctorDay,
  refreshAppointmentsForPatient,
  refreshNotificationsForPatient,
} from "./db-sync";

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

describe("appointment read-through", () => {
  /** A Prisma appointment row, as Neon returns it (BigInt money/time). */
  function neonRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "appt-neon-1",
      patientId: "u_patient2",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      dateKey: "2031-01-05",
      time: "09:00",
      visitType: "in-person",
      status: "booked",
      feeToman: 350000n,
      paymentStatus: "unpaid",
      createdAt: 1800000000000n,
      updatedAt: 1800000000000n,
      ...overrides,
    };
  }

  /** A working slot for Dr. Sara, far enough out that no other test books it. */
  function farWorkingSlot(minOffset: number): { dateKey: string; time: string } {
    const doctor = getDoctor("dr-sara-mohammadi");
    if (!doctor) throw new Error("seed doctor missing: dr-sara-mohammadi");
    for (let offset = minOffset; offset <= minOffset + 30; offset++) {
      const day = new Date();
      day.setDate(day.getDate() + offset);
      const slots = workingSlotsForDay(doctor, day);
      if (slots.length > 0) return { dateKey: dateKeyOf(day), time: slots[0] };
    }
    throw new Error("no far working day found");
  }

  /** A Prisma mock that answers findMany and absorbs the wired persist. */
  function prismaMock(findManyMock: ReturnType<typeof vi.fn>) {
    return { appointment: { findMany: findManyMock, upsert: vi.fn().mockResolvedValue({}) } };
  }

  /** The appointment shape the panel counts on — the API's `present` maps dateKey → date. */
  function asView(a: { id: string; dateKey: string; time: string; status: string }) {
    return { id: a.id, date: a.dateKey, time: a.time, status: a.status };
  }

  it("merges a Neon booking the cache never saw, so the slot reads taken", async () => {
    // Two-store simulation: `other` is the instance that took the
    // booking; its rows are what Neon holds. This process's store is
    // the stale instance — it booted before the booking existed.
    const { dateKey, time } = farWorkingSlot(60);
    const other = new AppointmentStore();
    const booked = other.book({ patientId: "u_patient2", doctorId: "dr-sara-mohammadi", dateKey, time, visitType: "in-person" });
    const findManyMock = vi.fn().mockResolvedValue([
      neonRow({ id: booked.id, dateKey, time, createdAt: BigInt(booked.createdAt), updatedAt: BigInt(booked.updatedAt) }),
    ]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    const doctor = getDoctor("dr-sara-mohammadi");
    if (!doctor) throw new Error("seed doctor missing: dr-sara-mohammadi");
    const day = parseDateKey(dateKey);
    if (!day) throw new Error(`bad dateKey: ${dateKey}`);
    expect(getDaySlots(doctor, day, appointmentStore.all(), new Date()).find((s) => s.time === time)).toEqual({ time, available: true });
    await refreshAppointmentsForDoctorDay("dr-sara-mohammadi", dateKey);
    expect(findManyMock).toHaveBeenCalledWith({ where: { doctorId: "dr-sara-mohammadi", dateKey } });
    expect(getDaySlots(doctor, day, appointmentStore.all(), new Date()).find((s) => s.time === time)).toEqual({ time, available: false });
  });

  it("merges a patient's Neon rows, so the dashboard count stops undercounting", async () => {
    const slotA = farWorkingSlot(70);
    const slotB = farWorkingSlot(80);
    const other = new AppointmentStore();
    const bookedA = other.book({ patientId: "u_patient2", doctorId: "dr-sara-mohammadi", dateKey: slotA.dateKey, time: slotA.time, visitType: "in-person" });
    const bookedB = other.book({ patientId: "u_patient2", doctorId: "dr-sara-mohammadi", dateKey: slotB.dateKey, time: slotB.time, visitType: "in-person" });
    const findManyMock = vi.fn().mockResolvedValue([
      neonRow({ id: bookedA.id, dateKey: slotA.dateKey, time: slotA.time, createdAt: BigInt(bookedA.createdAt), updatedAt: BigInt(bookedA.updatedAt) }),
      neonRow({ id: bookedB.id, dateKey: slotB.dateKey, time: slotB.time, createdAt: BigInt(bookedB.createdAt), updatedAt: BigInt(bookedB.updatedAt) }),
    ]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    const views = () => appointmentStore.listForPatient("u_patient2").map(asView);
    // Earlier tests in this file already refreshed one u_patient2 row
    // into the shared store — assert the delta, not an absolute zero.
    const before = upcomingAppointments(views()).length;
    await refreshAppointmentsForPatient("u_patient2");
    expect(findManyMock).toHaveBeenCalledWith({ where: { patientId: "u_patient2" } });
    expect(upcomingAppointments(views())).toHaveLength(before + 2);
  });

  it("replaces a stale cached row with a newer durable copy", async () => {
    const { dateKey, time } = farWorkingSlot(90);
    const local = appointmentStore.book({ patientId: "u_patient2", doctorId: "dr-sara-mohammadi", dateKey, time, visitType: "in-person" });
    // Neon holds a newer copy: the booking was cancelled on another instance.
    const findManyMock = vi.fn().mockResolvedValue([
      neonRow({ id: local.id, dateKey, time, status: "cancelled", updatedAt: BigInt(local.updatedAt + 1000) }),
    ]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    await refreshAppointmentsForDoctorDay("dr-sara-mohammadi", dateKey);
    expect(appointmentStore.getById(local.id)?.status).toBe("cancelled");
  });

  it("does not let an older durable copy clobber a newer in-memory change", async () => {
    const { dateKey, time } = farWorkingSlot(100);
    const local = appointmentStore.book({ patientId: "u_patient2", doctorId: "dr-sara-mohammadi", dateKey, time, visitType: "in-person" });
    appointmentStore.cancel(local.id, "u_patient2");
    const cancelled = appointmentStore.getById(local.id);
    if (!cancelled) throw new Error("booking missing after cancel");
    const findManyMock = vi.fn().mockResolvedValue([
      neonRow({ id: local.id, dateKey, time, status: "booked", updatedAt: BigInt(cancelled.updatedAt - 1000) }),
    ]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    await refreshAppointmentsForDoctorDay("dr-sara-mohammadi", dateKey);
    expect(appointmentStore.getById(local.id)?.status).toBe("cancelled");
  });

  it("resolves silently without a database instead of throwing", async () => {
    getPrismaMock.mockReturnValue(undefined);
    await expect(refreshAppointmentsForDoctorDay("dr-sara-mohammadi", "2031-01-05")).resolves.toBeUndefined();
    await expect(refreshAppointmentsForPatient("u_patient2")).resolves.toBeUndefined();
  });
});

describe("notification read-through", () => {
  /** A Prisma notification row, as Neon returns it. */
  function neonNotificationRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "ntf-neon-1",
      patientId: "u_patient2",
      type: "appointment_reminder",
      appointmentId: "appt-neon-1",
      titleFa: "یادآور نوبت",
      titleEn: "Appointment reminder",
      bodyFa: "نوبت بعدی شما با دکتر سارا محمدی در 2031-01-05 09:00 است.",
      bodyEn: "Your next appointment with Dr. Sara Mohammadi is on 2031-01-05 09:00.",
      read: false,
      createdAt: 1800000000000n,
      ...overrides,
    };
  }

  /** A Prisma mock that answers findMany and absorbs the wired persist. */
  function prismaMock(findManyMock: ReturnType<typeof vi.fn>) {
    return { notification: { findMany: findManyMock, upsert: vi.fn().mockResolvedValue({}) } };
  }

  it("restores a durable reminder another instance minted, so the check sees it", async () => {
    // Two-store simulation: the reminder lives in Neon (minted on
    // another instance) but not in this process's cache — without the
    // refresh, hasReminderFor misses and a second copy is created.
    const findManyMock = vi.fn().mockResolvedValue([neonNotificationRow()]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    expect(notificationStore.hasReminderFor("u_patient2", "appt-neon-1")).toBe(false);
    await refreshNotificationsForPatient("u_patient2");
    expect(findManyMock).toHaveBeenCalledWith({ where: { patientId: "u_patient2" } });
    expect(notificationStore.hasReminderFor("u_patient2", "appt-neon-1")).toBe(true);
  });

  it("restoring the same rows twice never duplicates the reminder", async () => {
    const findManyMock = vi.fn().mockResolvedValue([neonNotificationRow()]);
    getPrismaMock.mockReturnValue(prismaMock(findManyMock));
    await refreshNotificationsForPatient("u_patient2");
    await refreshNotificationsForPatient("u_patient2");
    expect(
      notificationStore.listForPatient("u_patient2").filter((n) => n.type === "appointment_reminder"),
    ).toHaveLength(1);
  });

  it("resolves silently without a database instead of throwing", async () => {
    getPrismaMock.mockReturnValue(undefined);
    await expect(refreshNotificationsForPatient("u_patient2")).resolves.toBeUndefined();
  });
});

describe("isSlotTakenPersistError", () => {
  it("recognises the no-overlap unique violation", () => {
    expect(isSlotTakenPersistError({ code: "P2002", meta: { target: ["doctorId", "dateKey", "time"] } })).toBe(true);
    expect(isSlotTakenPersistError({ code: "P2002", meta: { target: "appointments_no_overlap_idx" } })).toBe(true);
    expect(isSlotTakenPersistError({ code: "P2002" })).toBe(true);
  });

  it("rejects other failures", () => {
    expect(isSlotTakenPersistError({ code: "P2002", meta: { target: ["authority"] } })).toBe(false);
    expect(isSlotTakenPersistError({ code: "P2025" })).toBe(false);
    expect(isSlotTakenPersistError(new Error("neon down"))).toBe(false);
    expect(isSlotTakenPersistError(undefined)).toBe(false);
    expect(isSlotTakenPersistError("P2002")).toBe(false);
  });
});
