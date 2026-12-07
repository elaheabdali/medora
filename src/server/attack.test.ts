import { beforeAll, describe, expect, it } from "vitest";
import { appointmentStore, generateAvailableSlots, type Appointment } from "../lib/booking";
import { dateKeyOf } from "../lib/dates";
import { MedicalDocumentStore, RecordStore, type Prescription } from "../lib/patient";
import { paymentLedger, PaymentLedger } from "../lib/payments";
import { ensureVisitSeed, VISIT_APPOINTMENT_ID } from "../lib/patient-seed";
import { getDoctor } from "../lib/seed";
import {
  addClinicDoctor,
  checkInForClinic,
  completeVisit,
  requireDoctorProfile,
  requireSecretaryClinicId,
  setClinicDoctorActive,
  validateNewDoctor,
  type NewDoctorInput,
} from "../lib/staff";
import {
  assertCanAddDoctor,
  evaluateSubscription,
  seedSubscriptions,
  SubscriptionStore,
} from "../lib/subscriptions";
import { TenantAccessError } from "../lib/tenant";
import { findUserById, type User } from "../lib/users";
import { roomSideFor } from "../lib/visit";
import {
  handleGatewayCallback,
  initiateVisitPayment,
  refundIfPaid,
} from "./payments-service";
import { MockProvider, setPaymentProvider } from "./payments";

/**
 * Phase 8 attack tests — every hostile input must fail SAFE (a 4xx-style
 * error code, zero side effects), never silently succeed and never
 * corrupt money, ownership or tenancy.
 *
 * Coverage: duplicate payment callback (exactly one ledger entry),
 * cross-role access (each role blocked from other roles' operations),
 * IDOR (another party's appointments, documents, prescriptions and
 * visit rooms), invalid amounts (negative/zero/tampered), and an
 * expired subscription blocking doctor adds.
 *
 * Route-level guards that need a live session cookie (requirePatient /
 * requireAdmin / requireRoomParty) cannot run in unit tests — they are
 * covered by the Playwright E2E cross-tenant denial and the production
 * smoke instead (see README).
 */

const ORIGIN = "http://localhost:3000";
const patient = findUserById("u_patient") as User;
const doctorUser = findUserById("u_doctor") as User;
const secretary = findUserById("u_secretary") as User; // Pars Clinic
const admin = findUserById("u_admin") as User;
const sara = getDoctor("dr-sara-mohammadi")!;

/** A user that exists nowhere in the seed — the "other party". */
const otherPatient: User = {
  id: "u_other_patient",
  phone: "09120000009",
  role: "patient",
  name: { fa: "بیمار دیگر", en: "Other Patient" },
};
/** A secretary of a DIFFERENT clinic (Sina) — the cross-tenant actor. */
const sinaSecretary: User = {
  id: "u_secretary_sina",
  phone: "09120000008",
  role: "secretary",
  name: { fa: "منشی سینا", en: "Sina Secretary" },
  clinicId: "sina-clinic",
};

const mock = new MockProvider();

function bookFresh(visitType: "in-person" | "online" = "in-person"): Appointment {
  const now = new Date();
  const slot = generateAvailableSlots(sara, appointmentStore.all(), now, 21)[0];
  if (!slot) throw new Error("no free slot for test booking");
  return appointmentStore.book({
    patientId: patient.id,
    doctorId: sara.id,
    dateKey: dateKeyOf(slot.date),
    time: slot.time,
    visitType,
    now,
  });
}

async function payFresh(appt: Appointment) {
  const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
  mock.setOutcome(intent.authority, "success");
  const settled = await handleGatewayCallback(intent.authority, "OK", intent.amount);
  expect(settled).toMatchObject({ kind: "verified", alreadyVerified: false });
  return intent;
}

beforeAll(() => {
  setPaymentProvider(mock);
});

describe("duplicate payment callback", () => {
  it("replaying a verified callback settles nothing twice — exactly one ledger entry", async () => {
    const appt = bookFresh();
    const intent = await payFresh(appt);
    const before = paymentLedger.succeededFor("visit_fee", appt.id).length;
    expect(before).toBe(1);

    // Gateway retry / payer refresh: same authority, same amount.
    const replay = await handleGatewayCallback(intent.authority, "OK", intent.amount);
    expect(replay).toMatchObject({ kind: "verified", alreadyVerified: true });
    expect(paymentLedger.succeededFor("visit_fee", appt.id).length).toBe(1);
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("paid");

    // Even a replay with a tampered amount after settlement changes nothing.
    const tamperedReplay = await handleGatewayCallback(intent.authority, "OK", intent.amount + 1000);
    expect(tamperedReplay).toMatchObject({ kind: "verified", alreadyVerified: true });
    expect(paymentLedger.succeededFor("visit_fee", appt.id).length).toBe(1);
  });

  it("a retried cancel refunds at most once", async () => {
    const appt = bookFresh();
    await payFresh(appt);
    appointmentStore.cancel(appt.id, patient.id);
    const refund = refundIfPaid(appointmentStore.getById(appt.id)!);
    expect(refund).toBeDefined();
    expect(refundIfPaid(appointmentStore.getById(appt.id)!)).toBeUndefined();
    const refunds = paymentLedger
      .all()
      .filter((e) => e.kind === "refund" && e.refId === appt.id);
    expect(refunds).toHaveLength(1);
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("refunded");
  });
});

describe("tampered and invalid amounts", () => {
  it("a callback claiming a different amount is rejected and settles nothing", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    await expect(handleGatewayCallback(intent.authority, "OK", intent.amount + 1000)).rejects.toThrowError(
      expect.objectContaining({ code: "amount_mismatch" }),
    );
    // The intent stays open for the genuine callback; nothing settled.
    expect(appointmentStore.getById(appt.id)?.paymentStatus).toBe("pending");
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(0);
    // The genuine callback still works afterwards.
    mock.setOutcome(intent.authority, "success");
    const settled = await handleGatewayCallback(intent.authority, "OK", intent.amount);
    expect(settled).toMatchObject({ kind: "verified", alreadyVerified: false });
  });

  it("zero and negative callback amounts are rejected the same way", async () => {
    const appt = bookFresh();
    const { intent } = await initiateVisitPayment(patient, appt.id, "en", ORIGIN);
    for (const bad of [0, -1, -350000]) {
      await expect(handleGatewayCallback(intent.authority, "OK", bad)).rejects.toThrowError(
        expect.objectContaining({ code: "amount_mismatch" }),
      );
    }
    expect(paymentLedger.succeededFor("visit_fee", appt.id)).toHaveLength(0);
  });

  it("a negative, zero or fractional doctor fee is rejected at the domain layer", () => {
    const base: Omit<NewDoctorInput, "feeToman"> = {
      name: { fa: "دکتر تست", en: "Dr. Test" },
      specialtyId: "cardiology",
      visitTypes: ["in-person"],
    };
    expect(validateNewDoctor({ ...base, feeToman: -5 })).toBe("invalid_input");
    expect(validateNewDoctor({ ...base, feeToman: 0 })).toBe("invalid_input");
    expect(validateNewDoctor({ ...base, feeToman: 1.5 })).toBe("invalid_input");
    expect(validateNewDoctor({ ...base, feeToman: 350000 })).toBeUndefined();
  });

  it("paying a cancelled appointment, or paying twice, is refused", async () => {
    const cancelled = bookFresh();
    appointmentStore.cancel(cancelled.id, patient.id);
    await expect(initiateVisitPayment(patient, cancelled.id, "en", ORIGIN)).rejects.toThrowError(
      expect.objectContaining({ code: "not_payable" }),
    );

    const appt = bookFresh();
    await payFresh(appt);
    await expect(initiateVisitPayment(patient, appt.id, "en", ORIGIN)).rejects.toThrowError(
      expect.objectContaining({ code: "already_paid" }),
    );
  });
});

describe("cross-role access", () => {
  it("a patient cannot act as a doctor or a secretary", () => {
    expect(() => requireDoctorProfile(patient)).toThrowError(expect.objectContaining({ code: "forbidden" }));
    expect(() => requireSecretaryClinicId(patient)).toThrowError(expect.objectContaining({ code: "forbidden" }));
    expect(() =>
      addClinicDoctor(patient, {
        name: { fa: "دکتر تست", en: "Dr. Test" },
        specialtyId: "cardiology",
        feeToman: 300000,
        visitTypes: ["in-person"],
      }),
    ).toThrowError(expect.objectContaining({ code: "forbidden" }));
  });

  it("a secretary cannot complete visits or read the doctor profile", () => {
    const appt = bookFresh();
    expect(() => completeVisit(secretary, appt.id)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
    expect(() => requireDoctorProfile(secretary)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
  });

  it("a doctor cannot check patients in at reception", () => {
    const appt = bookFresh();
    expect(() => checkInForClinic(doctorUser, appt.id)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
  });

  it("an admin is never a visit party and cannot act as clinic staff", () => {
    ensureVisitSeed();
    const visit = appointmentStore.getById(VISIT_APPOINTMENT_ID)!;
    expect(() => roomSideFor(admin, visit)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
    expect(() => requireSecretaryClinicId(admin)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
    expect(() => requireDoctorProfile(admin)).toThrowError(expect.objectContaining({ code: "forbidden" }));
  });
});

describe("IDOR — another party's data", () => {
  it("another patient cannot cancel or reschedule my appointment", () => {
    const appt = bookFresh();
    expect(() => appointmentStore.cancel(appt.id, otherPatient.id)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    expect(() =>
      appointmentStore.reschedule(appt.id, otherPatient.id, { dateKey: appt.dateKey, time: appt.time }),
    ).toThrowError(expect.objectContaining({ code: "not_owner" }));
    expect(appointmentStore.getById(appt.id)?.status).toBe("booked");
  });

  it("another patient cannot read or delete my documents", () => {
    const store = new MedicalDocumentStore();
    const doc = store.add({
      patientId: patient.id,
      kind: "lab",
      name: "blood-test.png",
      mime: "image/png",
      size: 5,
      dataUrl: "data:image/png;base64,aGVsbG8=",
      appointmentId: "appt-x",
    });
    expect(store.listForPatient(otherPatient.id)).toHaveLength(0);
    expect(store.listForAppointment(otherPatient.id, "appt-x")).toHaveLength(0);
    expect(() => store.remove(doc.id, otherPatient.id)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    expect(store.listForPatient(patient.id)).toHaveLength(1);
  });

  it("another patient cannot read my prescriptions", () => {
    const store = new RecordStore();
    const rx: Prescription = {
      id: "rx-attack-1",
      appointmentId: "appt-attack-1",
      patientId: patient.id,
      doctorId: sara.id,
      clinicId: "pars-clinic",
      items: [{ name: { fa: "دارو", en: "Drug" }, dosage: "1x", instructions: { fa: "بعد از غذا", en: "After food" } }],
      notes: { fa: "", en: "" },
      issuedAt: Date.now(),
    };
    store.seed(rx);
    expect(store.forAppointment(otherPatient.id, "appt-attack-1")).toBeUndefined();
    expect(store.listForPatient(otherPatient.id)).toHaveLength(0);
    expect(store.forAppointment(patient.id, "appt-attack-1")?.id).toBe("rx-attack-1");
  });

  it("another patient, another doctor and a secretary cannot enter my visit room", () => {
    ensureVisitSeed();
    const visit = appointmentStore.getById(VISIT_APPOINTMENT_ID)!;
    expect(visit.patientId).toBe(patient.id);
    expect(() => roomSideFor(otherPatient, visit)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    const otherDoctor: User = {
      id: "u_doctor_other",
      phone: "09120000007",
      role: "doctor",
      name: { fa: "دکتر دیگر", en: "Other Doctor" },
      clinicId: "pars-clinic",
      doctorId: "dr-ali-rezaei",
    };
    expect(() => roomSideFor(otherDoctor, visit)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    expect(() => roomSideFor(secretary, visit)).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
    // The two real parties resolve fine.
    expect(roomSideFor(patient, visit)).toBe("patient");
    expect(roomSideFor(doctorUser, visit)).toBe("doctor");
  });

  it("a secretary of another clinic cannot check in, deactivate or manage my clinic", () => {
    const appt = bookFresh(); // Pars Clinic, Dr. Sara
    expect(() => checkInForClinic(sinaSecretary, appt.id)).toThrow(TenantAccessError);
    expect(() => setClinicDoctorActive(sinaSecretary, sara.id, false)).toThrow(TenantAccessError);
    expect(appointmentStore.getById(appt.id)?.status).toBe("booked");
    expect(getDoctor(sara.id)?.active).not.toBe(false);
  });
});

describe("expired subscription blocks doctor adds", () => {
  it("Mehr (expired, no auto-renew) cannot add doctors; Pars (active) can; Sina (at cap) cannot", () => {
    const store = new SubscriptionStore();
    const ledger = new PaymentLedger();
    const now = new Date();
    seedSubscriptions(store, now);

    const mehr = evaluateSubscription(store, ledger, "mehr-clinic", now);
    expect(mehr?.status).toBe("expired");
    expect(() => assertCanAddDoctor(store, ledger, "mehr-clinic", 0)).toThrowError(
      expect.objectContaining({ code: "subscription_inactive" }),
    );

    // Pars is active with auto-renew and room under its cap of 10.
    expect(assertCanAddDoctor(store, ledger, "pars-clinic", 5).status).toBe("active");

    // Sina is on Starter (cap 3) and already has 4 active doctors.
    expect(() => assertCanAddDoctor(store, ledger, "sina-clinic", 4)).toThrowError(
      expect.objectContaining({ code: "plan_doctor_cap" }),
    );
  });
});
