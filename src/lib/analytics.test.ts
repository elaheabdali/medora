import { describe, expect, it } from "vitest";
import type { Appointment } from "./booking";
import { computeClinicAnalytics, parseAnalyticsDays } from "./analytics";
import type { LedgerEntry } from "./payments";
import { DOCTORS } from "./seed";

// Fixed clock: Saturday 2026-12-05 12:00 Tehran. The window covers
// 30 days back; appointments and ledger entries below are placed
// inside it by hand, so the aggregates are exact by construction.
const NOW = new Date(2026, 11, 5, 12, 0, 0);

const SARA_ID = "dr-sara-mohammadi";
const ALI_ID = "dr-ali-rezaei";
const MARYAM_ID = "dr-maryam-karimi"; // sina-clinic — must never leak in

let apptCounter = 0;
function appointment(overrides: Partial<Appointment>): Appointment {
  apptCounter += 1;
  return {
    id: `appt-analytics-${apptCounter}`,
    patientId: "u_patient",
    doctorId: SARA_ID,
    clinicId: "pars-clinic",
    dateKey: "2026-12-05",
    time: "09:00",
    visitType: "in-person",
    status: "booked",
    feeToman: 350000,
    paymentStatus: "unpaid",
    createdAt: NOW.getTime(),
    updatedAt: NOW.getTime(),
    ...overrides,
  };
}

let ledgerCounter = 0;
function ledger(overrides: Partial<LedgerEntry>): LedgerEntry {
  ledgerCounter += 1;
  return {
    id: `led-analytics-${ledgerCounter}`,
    kind: "visit_fee",
    clinicId: "pars-clinic",
    refId: "appt-analytics-1",
    patientId: "u_patient",
    amount: 350000,
    status: "succeeded",
    authority: undefined,
    gatewayRef: undefined,
    memo: undefined,
    idempotencyKey: `analytics-${ledgerCounter}`,
    createdAt: NOW.getTime(),
    ...overrides,
  };
}

describe("clinic analytics", () => {
  it("sums visit-fee revenue minus refunds, scoped to the clinic and window", () => {
    const result = computeClinicAnalytics({
      clinicId: "pars-clinic",
      days: 30,
      now: NOW,
      appointments: [],
      ledger: [
        ledger({ amount: 350000 }),
        ledger({ amount: 300000, refId: "appt-analytics-2" }),
        // A refund claws money back; a Sina entry and an out-of-window
        // entry must not leak into the Pars totals.
        ledger({ kind: "refund", status: "refunded", amount: 350000, refId: "appt-analytics-1" }),
        ledger({ clinicId: "sina-clinic", amount: 999000 }),
        ledger({ amount: 500000, createdAt: new Date(2026, 9, 1).getTime() }),
      ],
      doctors: DOCTORS,
    });
    expect(result.collectedToman).toBe(650000);
    expect(result.refundedToman).toBe(350000);
    expect(result.revenueToman).toBe(300000);
  });

  it("computes fill rate from schedules and held appointments", () => {
    // Pars Clinic has 7 doctors; over the last 7 days ending
    // Saturday 2026-12-05 their schedules offer 191 slots in total
    // (25 + 36 + 30 + 25 + 30 + 15 + 30). Two held appointments →
    // 2/191.
    const result = computeClinicAnalytics({
      clinicId: "pars-clinic",
      days: 7,
      now: NOW,
      appointments: [
        appointment({ dateKey: "2026-12-05", time: "09:00" }),
        appointment({ dateKey: "2026-12-04", time: "09:00", status: "completed", paymentStatus: "paid" }),
        // Cancelled holds no slot; a Sina appointment is not Pars's.
        appointment({ dateKey: "2026-12-05", time: "09:30", status: "cancelled" }),
        appointment({ doctorId: MARYAM_ID, clinicId: "sina-clinic", dateKey: "2026-12-05" }),
      ],
      ledger: [],
      doctors: DOCTORS,
    });
    expect(result.offeredSlots).toBe(191);
    expect(result.takenSlots).toBe(2);
    expect(result.fillRate).toBeCloseTo(2 / 191, 10);
    expect(result.appointmentsTotal).toBe(3);
    expect(result.completedVisits).toBe(1);
    expect(result.paidVisits).toBe(1);
  });

  it("ranks popular doctors by visits, with paid-fee revenue", () => {
    const result = computeClinicAnalytics({
      clinicId: "pars-clinic",
      days: 30,
      now: NOW,
      appointments: [
        appointment({ doctorId: SARA_ID, status: "completed", paymentStatus: "paid", feeToman: 350000 }),
        appointment({ doctorId: SARA_ID, status: "completed", paymentStatus: "paid", feeToman: 350000, time: "09:30" }),
        appointment({ doctorId: ALI_ID, status: "booked", feeToman: 300000, time: "16:00" }),
      ],
      ledger: [],
      doctors: DOCTORS,
    });
    expect(result.topDoctors[0]?.doctorId).toBe(SARA_ID);
    expect(result.topDoctors[0]?.completed).toBe(2);
    expect(result.topDoctors[0]?.revenueToman).toBe(700000);
    expect(result.topDoctors[1]?.doctorId).toBe(ALI_ID);
    expect(result.topDoctors[1]?.booked).toBe(1);
    expect(result.topDoctors[1]?.revenueToman).toBe(0);
  });

  it("builds a 7-day trend from visit days and ledger days", () => {
    const result = computeClinicAnalytics({
      clinicId: "pars-clinic",
      days: 30,
      now: NOW,
      appointments: [appointment({ dateKey: "2026-12-05" }), appointment({ dateKey: "2026-12-03", time: "09:30" })],
      ledger: [ledger({ amount: 350000, createdAt: new Date(2026, 11, 5, 10, 0, 0).getTime() })],
      doctors: DOCTORS,
    });
    expect(result.weeklyTrend).toHaveLength(7);
    expect(result.weeklyTrend[6]).toEqual({ dateKey: "2026-12-05", appointments: 1, revenueToman: 350000 });
    expect(result.weeklyTrend[4]).toEqual({ dateKey: "2026-12-03", appointments: 1, revenueToman: 0 });
    expect(result.weeklyTrend[0]).toEqual({ dateKey: "2026-11-29", appointments: 0, revenueToman: 0 });
  });

  it("returns a null fill rate when no slots were offered", () => {
    const result = computeClinicAnalytics({
      clinicId: "mehr-clinic",
      days: 1,
      now: NOW,
      appointments: [],
      ledger: [],
      // No doctors: nothing offered, nothing taken.
      doctors: [],
    });
    expect(result.fillRate).toBeNull();
    expect(result.offeredSlots).toBe(0);
  });
});

describe("parseAnalyticsDays", () => {
  it("accepts 7 and 90, defaults everything else to 30", () => {
    expect(parseAnalyticsDays("7")).toBe(7);
    expect(parseAnalyticsDays("90")).toBe(90);
    expect(parseAnalyticsDays("30")).toBe(30);
    expect(parseAnalyticsDays("14")).toBe(30);
    expect(parseAnalyticsDays(null)).toBe(30);
  });
});
