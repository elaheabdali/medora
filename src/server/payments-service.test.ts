import { beforeAll, describe, expect, it } from "vitest";
import { appointmentStore, generateAvailableSlots } from "../lib/booking";
import { addDays, dateKeyOf } from "../lib/dates";
import { notificationStore } from "../lib/patient";
import { paymentIntentStore, paymentLedger } from "../lib/payments";
import { getDoctor } from "../lib/seed";
import { addClinicDoctor } from "../lib/staff";
import { subscriptionStore } from "../lib/subscriptions";
import { findUserById, type User } from "../lib/users";
import {
  changeOrSubscribe,
  getSubscriptionOverview,
  handleGatewayCallback,
  initiateVisitPayment,
  refundIfPaid,
} from "./payments-service";
import { MockProvider, ZarinpalSandboxProvider, setPaymentProvider } from "./payments";

/**
 * Phase 6 end-to-end payment flows against the singleton stores and the
 * mock gateway: visit-fee payment with an idempotent callback, amount
 * verification, failure + retry, refund on cancel, pro-rated clinic
 * plan changes through the same gateway, and the graceful Zarinpal
 * failure when no merchant id is configured.
 */

const ORIGIN = "http://localhost:3000";
const patient = findUserById("u_patient") as User;
const doctorUser = findUserById("u_doctor") as User;
const secretary = findUserById("u_secretary") as User; // Pars Clinic
const mock = new MockProvider();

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

async function succeed(authority: string, amount: number) {
  mock.setOutcome(authority, "success");
  return handleGatewayCallback(authority, "OK", amount);
}

function paymentNotes(type: string) {
  return notificationStore.listForPatient(patient.id).filter((n) => n.type === type);
}

beforeAll(() => {
  setPaymentProvider(mock);
});

describe("visit-fee payment", () => {
  let paidAppointmentId = "";
  let paidAuthority = "";
  let paidAmount = 0;

  it("book → initiate → mock success → paid, with a ledger credit and a patient notification", async () => {
    const appt = bookFresh();
    paidAppointmentId = appt.id;
    expect(appt.paymentStatus).toBe("unpaid");
    expect(appt.feeToman).toBe(sara.feeToman);

    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    paidAuthority = intent.authority;
    paidAmount = intent.amount;
    expect(intent.amount).toBe(sara.feeToman);
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("pending");

    const settled = await succeed(intent.authority, intent.amount);
    expect(settled).toMatchObject({ kind: "verified", alreadyVerified: false });
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("paid");
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(1);
    expect(paymentNotes("payment_succeeded").length).toBeGreaterThanOrEqual(1);
  });

  it("replaying the same callback credits exactly once", async () => {
    const notesBefore = paymentNotes("payment_succeeded").length;
    const replay = await handleGatewayCallback(paidAuthority, "OK", paidAmount);
    expect(replay).toMatchObject({ kind: "verified", alreadyVerified: true });
    expect(paymentLedger.succeededFor("visit_fee", paidAppointmentId)).toHaveLength(1);
    expect(appointmentStore.getById(paidAppointmentId)?.paymentStatus).toBe("paid");
    expect(paymentNotes("payment_succeeded").length).toBe(notesBefore);
  });

  it("a tampered callback amount is rejected and settles nothing", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    await expect(handleGatewayCallback(intent.authority, "OK", intent.amount + 1)).rejects.toMatchObject({
      code: "amount_mismatch",
    });
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("pending");
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(0);
    // The honest callback still works afterwards.
    await succeed(intent.authority, intent.amount);
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("paid");
  });

  it("a failed payment leaves the appointment payable again with a fresh intent", async () => {
    const appt = bookFresh();
    const first = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    mock.setOutcome(first.intent.authority, "fail");
    const failed = await handleGatewayCallback(first.intent.authority, "NOK", first.intent.amount);
    expect(failed.kind).toBe("failed");
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("failed");

    const second = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    expect(second.intent.id).not.toBe(first.intent.id);
    await succeed(second.intent.authority, second.intent.amount);
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("paid");
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(1);
  });

  it("only the owning patient can pay; a paid appointment cannot be paid again", async () => {
    const appt = bookFresh();
    await expect(initiateVisitPayment(doctorUser, appt.id, "en", ORIGIN)).rejects.toMatchObject({ code: "not_owner" });
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    await succeed(intent.authority, intent.amount);
    await expect(initiateVisitPayment(patient, appt.id, "en", ORIGIN)).rejects.toMatchObject({ code: "already_paid" });
  });

  it("a past slot cannot be paid for, even though it is still booked and unpaid", async () => {
    // The live Dec 9 follow-up: a still-booked yesterday appointment
    // showed a pay button under the Past filter. The list hides the
    // button (same isPayableAppointment rule); the service must also
    // refuse a direct API call, because a missed visit can never be
    // attended. The row is inserted directly: book() rightly refuses
    // the past, and the time need not be a real working slot — the
    // service only checks the slot instant.
    const past = {
      id: "appt-past-pay-test",
      patientId: patient.id,
      doctorId: sara.id,
      clinicId: sara.clinicId,
      dateKey: dateKeyOf(addDays(new Date(), -1)),
      time: "10:00",
      visitType: "in-person" as const,
      status: "booked" as const,
      feeToman: sara.feeToman,
      paymentStatus: "unpaid" as const,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    appointmentStore.insertSeeded(past);
    await expect(initiateVisitPayment(patient, past.id, "en", ORIGIN)).rejects.toMatchObject({
      code: "not_payable",
    });
    expect(paymentIntentStore.findInitiated("visit_fee", past.id)).toBeUndefined();
  });

  it("cancelling a paid appointment records exactly one refund", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    await succeed(intent.authority, intent.amount);
    appointmentStore.cancel(appt.id, patient.id);
    const refund = refundIfPaid(appointmentStore.getById(appt.id)!);
    expect(refund).toBeDefined();
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("refunded");
    expect(paymentLedger.all().filter((e) => e.kind === "refund" && e.refId === appt.id)).toHaveLength(1);
    expect(refundIfPaid(appointmentStore.getById(appt.id)!)).toBeUndefined();
    expect(paymentLedger.all().filter((e) => e.kind === "refund" && e.refId === appt.id)).toHaveLength(1);
  });

  it("zarinpal without a merchant id fails gracefully and touches nothing", async () => {
    setPaymentProvider(new ZarinpalSandboxProvider(undefined));
    try {
      const appt = bookFresh();
      await expect(initiateVisitPayment(patient, appt.id, "en", ORIGIN)).rejects.toMatchObject({
        code: "merchant_not_configured",
      });
      expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("unpaid");
      expect(paymentIntentStore.findInitiated("visit_fee", appt.id)).toBeUndefined();
    } finally {
      setPaymentProvider(mock);
    }
  });
});

describe("clinic subscription changes through the gateway", () => {
  it("upgrade charges the pro-rated quote captured at initiation", async () => {
    const overview = getSubscriptionOverview(secretary);
    expect(overview.subscription?.planId).toBe("clinic");

    const result = await changeOrSubscribe(secretary, "hospital", "en", ORIGIN);
    if (result.kind !== "redirect") throw new Error("expected a gateway redirect");
    expect(result.quote.charge).toBe(3_900_000 - result.quote.unusedCredit);
    expect(result.quote.charge).toBeGreaterThan(0);

    await succeed(result.intent.authority, result.intent.amount);
    const after = getSubscriptionOverview(secretary);
    expect(after.subscription?.planId).toBe("hospital");
    expect(after.subscription?.lastPricePaid).toBe(3_900_000);
    const entry = paymentLedger
      .listForClinic("pars-clinic")
      .find((e) => e.kind === "subscription" && e.memo === "plan_change");
    expect(entry?.amount).toBe(result.quote.charge);
  });

  it("downgrade with excess credit applies immediately, no gateway trip", async () => {
    const result = await changeOrSubscribe(secretary, "clinic", "en", ORIGIN);
    expect(result.kind).toBe("applied");
    if (result.kind === "applied") {
      expect(result.quote.charge).toBe(0);
      expect(result.quote.excessCredit).toBeGreaterThan(0);
    }
    expect(getSubscriptionOverview(secretary).subscription?.planId).toBe("clinic");
  });

  it("dropping to Starter blocks adding doctors beyond the cap of 3", async () => {
    const result = await changeOrSubscribe(secretary, "starter", "en", ORIGIN);
    expect(result.kind).toBe("applied");
    const overview = getSubscriptionOverview(secretary);
    expect(overview.subscription?.doctorCap).toBe(3);
    expect(overview.doctorsUsed).toBeGreaterThan(3); // grandfathered, not removed
    expect(() =>
      addClinicDoctor(secretary, {
        name: { fa: "دکتر تست سقف", en: "Dr. Cap Test" },
        specialtyId: "cardiology",
        feeToman: 100_000,
        visitTypes: ["online"],
      }),
    ).toThrowError(expect.objectContaining({ code: "plan_doctor_cap" }));
  });

  it("upgrading back to Clinic restores headroom", async () => {
    const result = await changeOrSubscribe(secretary, "clinic", "en", ORIGIN);
    if (result.kind !== "redirect") throw new Error("expected a gateway redirect");
    await succeed(result.intent.authority, result.intent.amount);
    const overview = getSubscriptionOverview(secretary);
    expect(overview.subscription?.planId).toBe("clinic");
    expect(subscriptionStore.get("pars-clinic")?.status).toBe("active");
  });
});
