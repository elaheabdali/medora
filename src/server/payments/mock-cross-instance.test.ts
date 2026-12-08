import { beforeAll, describe, expect, it } from "vitest";
import { appointmentStore, generateAvailableSlots } from "../../lib/booking";
import { dateKeyOf } from "../../lib/dates";
import { paymentLedger } from "../../lib/payments";
import { getDoctor } from "../../lib/seed";
import { findUserById, type User } from "../../lib/users";
import { handleGatewayCallback, initiateVisitPayment } from "../payments-service";
import { MockProvider, setPaymentProvider } from "./index";

/**
 * Cross-instance mock payments (reproduces the production bug).
 *
 * On Vercel the request that mints a mock authority (POST
 * /api/payments/appointments/:id) and the request that renders the pay
 * page (GET /[locale]/pay/[authority]) can land on different
 * serverless instances. The mock provider's per-authority maps are
 * per-instance memory, so a FRESH provider — one that never saw
 * requestPayment — must still be able to resolve the authority from
 * the durable payment record. Before the fix every test below fails:
 * amountFor returns undefined, setOutcome throws unknown_authority,
 * and the callback fails the payment.
 */

const ORIGIN = "http://localhost:3000";
const patient = findUserById("u_patient") as User;
const sara = getDoctor("dr-sara-mohammadi")!;

function bookFresh() {
  const now = new Date();
  const slot = generateAvailableSlots(sara, appointmentStore.all(), now, 21)[0];
  if (!slot) throw new Error("no free slot for test booking");
  return appointmentStore.book({
    patientId: patient.id,
    doctorId: sara.id,
    dateKey: dateKeyOf(slot.date),
    time: slot.time,
    visitType: "in-person",
    now,
  });
}

const mockA = new MockProvider();

beforeAll(() => {
  setPaymentProvider(mockA);
});

describe("mock authority on a fresh instance", () => {
  it("a fresh provider resolves the amount of an authority minted by another instance", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    const fresh = new MockProvider();
    expect(fresh.amountFor(intent.authority)).toBe(intent.amount);
  });

  it("a fresh provider records the payer decision for an authority minted by another instance", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    const fresh = new MockProvider();
    expect(() => fresh.setOutcome(intent.authority, "success")).not.toThrow();
  });

  it("the callback verifies on a fresh provider after the payer chose success elsewhere", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    const fresh = new MockProvider();
    fresh.setOutcome(intent.authority, "success");
    setPaymentProvider(fresh);
    const settled = await handleGatewayCallback(intent.authority, "OK", intent.amount);
    expect(settled).toMatchObject({ kind: "verified", alreadyVerified: false });
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("paid");
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(1);
    setPaymentProvider(mockA);
  });
});
