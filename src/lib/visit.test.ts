import { beforeEach, describe, expect, it } from "vitest";
import { appointmentStore, BookingError, type Appointment } from "./booking";
import { parseDateKey, slotDateTime } from "./dates";
import { notificationStore, recordStore } from "./patient";
import { completeVisit } from "./staff";
import { findUserById, type User } from "./users";
import {
  assertOnline,
  effectiveRoomWindow,
  JOIN_EARLY_MINUTES,
  MAX_CHAT_CHARS,
  roomClosedReason,
  roomSideFor,
  roomWindow,
  slotMinutesFor,
  validateChatText,
  VisitError,
  visitRoomStore,
  VisitRoomStore,
  type RoomSide,
} from "./visit";

/**
 * Phase 7 — telehealth visit room.
 *
 * Fixed clock: Saturday 2026-12-05, with a synthetic online appointment
 * at 10:00 for the demo patient with the demo doctor (dr-sara-mohammadi,
 * pars-clinic). The join window opens at 09:45 (JOIN_EARLY_MINUTES
 * before the slot). Appointments are built directly as records (the
 * room layer reads appointment fields, it does not re-run booking).
 */

const DAY = "2026-12-05";
const SLOT_TIME = "10:00";
// Fixed clocks are Tehran wall times, built with slotDateTime so they
// mean the same instant in any runner timezone (see lib/dates.ts).
const at = (time: string): Date => slotDateTime(parseDateKey(DAY) as Date, time);
const BEFORE_WINDOW = at("09:44"); // 16 min before
const IN_WINDOW = at("09:50"); // 10 min before
const LIVE_AT = at("10:01");
const END_AT = at("10:21"); // 20 minutes later

const patient = findUserById("u_patient") as User;
const doctor = findUserById("u_doctor") as User;
const secretary = findUserById("u_secretary") as User;
const admin = findUserById("u_admin") as User;

/** A doctor user for a different doctor of the SAME clinic (Pars). */
const sameClinicDoctor: User = {
  id: "u_doctor_other_pars",
  phone: "09120000099",
  role: "doctor",
  name: { fa: "دکتر علی رضایی", en: "Dr. Ali Rezaei" },
  clinicId: "pars-clinic",
  doctorId: "dr-ali-rezaei",
};

/** A doctor user for a doctor of a FOREIGN clinic (Sina). */
const foreignDoctor: User = {
  id: "u_doctor_sina",
  phone: "09120000098",
  role: "doctor",
  name: { fa: "دکتر نیلوفر رحیمی", en: "Dr. Niloofar Rahimi" },
  clinicId: "sina-clinic",
  doctorId: "dr-niloofar-rahimi",
};

const otherPatient: User = {
  id: "u_other_patient",
  phone: "09120000097",
  role: "patient",
  name: { fa: "بیمار دیگر", en: "Other Patient" },
};

let counter = 0;
function onlineAppointment(overrides: Partial<Appointment> = {}): Appointment {
  counter += 1;
  return {
    id: `appt-visit-test-${counter}`,
    patientId: patient.id,
    doctorId: "dr-sara-mohammadi",
    clinicId: "pars-clinic",
    dateKey: DAY,
    time: SLOT_TIME,
    visitType: "online",
    status: "booked",
    feeToman: 350000,
    paymentStatus: "paid",
    createdAt: IN_WINDOW.getTime(),
    updatedAt: IN_WINDOW.getTime(),
    ...overrides,
  };
}

function expectVisitError(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VisitError);
    expect((error as VisitError).code).toBe(code);
    return;
  }
  throw new Error(`expected VisitError ${code}, but nothing was thrown`);
}

describe("room access (party resolution)", () => {
  it("the appointment's own patient and doctor are the two parties", () => {
    const a = onlineAppointment();
    expect(roomSideFor(patient, a)).toBe("patient");
    expect(roomSideFor(doctor, a)).toBe("doctor");
  });

  it("another patient is not_owner", () => {
    expectVisitError(() => roomSideFor(otherPatient, onlineAppointment()), "not_owner");
  });

  it("another doctor of the same clinic is not_owner", () => {
    expectVisitError(() => roomSideFor(sameClinicDoctor, onlineAppointment()), "not_owner");
  });

  it("a foreign clinic's doctor is not_owner (tenant isolation)", () => {
    expectVisitError(() => roomSideFor(foreignDoctor, onlineAppointment()), "not_owner");
  });

  it("secretary and admin are forbidden — never visit parties", () => {
    expectVisitError(() => roomSideFor(secretary, onlineAppointment()), "forbidden");
    expectVisitError(() => roomSideFor(admin, onlineAppointment()), "forbidden");
  });

  it("an in-person appointment has no room", () => {
    expectVisitError(() => assertOnline(onlineAppointment({ visitType: "in-person" })), "not_online");
    expect(() => assertOnline(onlineAppointment())).not.toThrow();
  });
});

describe("join window", () => {
  it("opens exactly JOIN_EARLY_MINUTES before the slot", () => {
    const a = onlineAppointment();
    expect(roomWindow(a, BEFORE_WINDOW)).toBe("before");
    const opensAt = at("09:45");
    expect(roomWindow(a, opensAt)).toBe("open");
    expect(roomWindow(a, IN_WINDOW)).toBe("open");
  });

  it("a 16:00 Tehran slot opens at 15:45 Tehran even when the server runs in UTC", () => {
    // Regression: the production server runs in UTC, and slot times were
    // read in the server's local timezone — so a 16:00 Tehran slot was
    // treated as 16:00 UTC (19:30 Tehran) and its room stayed closed
    // at 16:55 Tehran. These clocks are built as UTC instants, the way
    // a UTC server sees them: 15:45 Tehran = 12:15 UTC, 15:50 = 12:20,
    // 15:30 = 12:00. (December: Tehran is UTC+3:30, no DST.)
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    const opensAt = new Date(Date.UTC(2026, 11, 8, 12, 15));
    expect(roomWindow(a, opensAt)).toBe("open");
    expect(roomWindow(a, new Date(Date.UTC(2026, 11, 8, 12, 20)))).toBe("open");
    expect(roomWindow(a, new Date(Date.UTC(2026, 11, 8, 12, 0)))).toBe("before");
    // And joining at 15:50 Tehran succeeds instead of throwing too_early.
    const store = new VisitRoomStore();
    expect(() => store.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20)))).not.toThrow();
    expect(JOIN_EARLY_MINUTES).toBe(15);
  });

  it("the reported live case: at 16:55 Tehran the 16:30 visit is joinable", () => {
    // 17 Azar 1405, Dr. Sara's 30-minute slot ends 17:00 Tehran. On the
    // production site this exact case showed "not yet open" at 16:55
    // Tehran because the server (UTC) read the slot as 16:30 UTC.
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:30" });
    const at1655 = new Date(Date.UTC(2026, 11, 8, 13, 25)); // 16:55 Tehran
    expect(roomWindow(a, at1655)).toBe("open");
    const store = new VisitRoomStore();
    expect(() => store.join(a, "patient", at1655)).not.toThrow();
  });

  it("at 15:40 Tehran the 16:00 visit is not yet open", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    const at1540 = new Date(Date.UTC(2026, 11, 8, 12, 10)); // 15:40 Tehran
    expect(roomWindow(a, at1540)).toBe("before");
    const store = new VisitRoomStore();
    expectVisitError(() => store.join(a, "patient", at1540), "too_early");
  });

  it("past the slot end the room is closed, not 'not yet open'", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    // 16:30 Tehran is the slot end (30-minute slot): still open.
    expect(roomWindow(a, new Date(Date.UTC(2026, 11, 8, 13, 0)))).toBe("open");
    // One minute later it is closed — and stays closed, it never flips
    // back to "before".
    expect(roomWindow(a, new Date(Date.UTC(2026, 11, 8, 13, 1)))).toBe("closed");
    expect(roomWindow(a, new Date(Date.UTC(2026, 11, 8, 14, 30)))).toBe("closed");
    const store = new VisitRoomStore();
    expectVisitError(() => store.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 14, 30))), "wrong_state");
  });

  it("the slot end uses the doctor's slot length", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    const at1645 = new Date(Date.UTC(2026, 11, 8, 13, 15)); // 16:45 Tehran
    expect(roomWindow(a, at1645, 60)).toBe("open");
    expect(roomWindow(a, at1645, 30)).toBe("closed");
    expect(roomWindow(a, at1645)).toBe("closed"); // Dr. Sara's Tuesday slot is 30 minutes
  });

  it("slotMinutesFor reads the doctor's schedule, falling back to 30", () => {
    expect(slotMinutesFor(onlineAppointment({ dateKey: "2026-12-08" }))).toBe(30); // Tuesday, Dr. Sara works
    expect(slotMinutesFor(onlineAppointment({ doctorId: "dr-unknown", dateKey: "2026-12-08" }))).toBe(30);
    expect(slotMinutesFor(onlineAppointment({ dateKey: "2026-12-11" }))).toBe(30); // Friday: Dr. Sara is off
    expect(slotMinutesFor(onlineAppointment({ dateKey: "not-a-date" }))).toBe(30);
  });

  it("a visit already in progress stays joinable past the slot end", () => {
    const store = new VisitRoomStore();
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    store.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20))); // 15:50 Tehran
    store.join(a, "doctor", new Date(Date.UTC(2026, 11, 8, 12, 35))); // 16:05 Tehran → live
    store.leave(a.id, "doctor");
    // 16:35 Tehran is past the 16:30 slot end, but the visit started,
    // so the doctor can rejoin and the room goes live again.
    const rejoined = store.join(a, "doctor", new Date(Date.UTC(2026, 11, 8, 13, 5)));
    expect(rejoined.room.status).toBe("live");
  });

  it("a resolved appointment's room stays closed even while waiting", () => {
    const store = new VisitRoomStore();
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    store.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20))); // 15:50 Tehran → waiting
    // The visit started, but the appointment was then resolved (e.g. the
    // doctor completed it from the panel): past the 16:30 slot end the
    // lifecycle, not the room state, decides — nobody can (re)join.
    const pastEnd = new Date(Date.UTC(2026, 11, 8, 13, 5)); // 16:35 Tehran
    expectVisitError(() => store.join({ ...a, status: "completed" }, "doctor", pastEnd), "wrong_state");
    expectVisitError(() => store.join({ ...a, status: "cancelled" }, "doctor", pastEnd), "wrong_state");
  });

  it("joining before the window is too_early", () => {
    const store = new VisitRoomStore();
    expectVisitError(() => store.join(onlineAppointment(), "patient", BEFORE_WINDOW), "too_early");
  });

  it("a completed or cancelled appointment's room is closed", () => {
    expect(roomWindow(onlineAppointment({ status: "completed" }), IN_WINDOW)).toBe("closed");
    expect(roomWindow(onlineAppointment({ status: "cancelled" }), IN_WINDOW)).toBe("closed");
    const store = new VisitRoomStore();
    expectVisitError(() => store.join(onlineAppointment({ status: "cancelled" }), "patient", IN_WINDOW), "wrong_state");
  });

  it("a checked_in online appointment can still be joined", () => {
    const store = new VisitRoomStore();
    const { room } = store.join(onlineAppointment({ status: "checked_in" }), "patient", IN_WINDOW);
    expect(room.status).toBe("waiting");
  });
});

describe("closed reason and effective window", () => {
  it("roomClosedReason distinguishes a resolved visit from an ended slot", () => {
    // A completed/cancelled appointment is closed for its own sake —
    // the reason is the lifecycle, whatever the clock says.
    expect(roomClosedReason(onlineAppointment({ status: "completed" }), IN_WINDOW)).toBe("resolved");
    expect(roomClosedReason(onlineAppointment({ status: "cancelled" }), IN_WINDOW)).toBe("resolved");
    // A still-booked appointment past its slot end (Dr. Sara's Tuesday
    // 16:00 slot ends 16:30 Tehran) is closed because the time passed.
    const pastEnd = new Date(Date.UTC(2026, 11, 8, 13, 1)); // 16:31 Tehran
    expect(roomClosedReason(onlineAppointment({ dateKey: "2026-12-08", time: "16:00" }), pastEnd)).toBe(
      "slot_ended",
    );
    // Before/open: there is no closed reason to report.
    expect(roomClosedReason(onlineAppointment(), IN_WINDOW)).toBeUndefined();
    expect(roomClosedReason(onlineAppointment(), BEFORE_WINDOW)).toBeUndefined();
  });

  it("effectiveRoomWindow is closed past the slot end for a room that never started", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    expect(effectiveRoomWindow(a, new Date(Date.UTC(2026, 11, 8, 13, 5)))).toBe("closed");
  });

  it("effectiveRoomWindow stays open past the slot end while the visit is in progress", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    visitRoomStore.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20))); // 15:50 Tehran → waiting
    expect(effectiveRoomWindow(a, new Date(Date.UTC(2026, 11, 8, 13, 5)))).toBe("open"); // 16:35 Tehran
  });

  it("effectiveRoomWindow is closed for a resolved appointment even while the room waits", () => {
    const a = onlineAppointment({ dateKey: "2026-12-08", time: "16:00" });
    visitRoomStore.join(a, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20))); // 15:50 Tehran → waiting
    const pastEnd = new Date(Date.UTC(2026, 11, 8, 13, 5)); // 16:35 Tehran
    expect(effectiveRoomWindow({ ...a, status: "completed" }, pastEnd)).toBe("closed");
    expect(effectiveRoomWindow({ ...a, status: "cancelled" }, pastEnd)).toBe("closed");
  });
});

describe("room state machine", () => {
  let store: VisitRoomStore;
  let a: Appointment;
  beforeEach(() => {
    store = new VisitRoomStore();
    a = onlineAppointment();
  });

  it("scheduled → waiting on first join, → live on second, with liveAt set", () => {
    const first = store.join(a, "patient", IN_WINDOW);
    expect(first.room.status).toBe("waiting");
    expect(first.wentLive).toBe(false);
    const second = store.join(a, "doctor", LIVE_AT);
    expect(second.room.status).toBe("live");
    expect(second.wentLive).toBe(true);
    expect(second.room.liveAt).toBe(LIVE_AT.getTime());
  });

  it("re-joining the same side is an idempotent reconnect (no second wentLive)", () => {
    store.join(a, "patient", IN_WINDOW);
    const again = store.join(a, "patient", LIVE_AT);
    expect(again.wentLive).toBe(false);
    expect(again.room.status).toBe("waiting");
  });

  it("leaving a live room drops it to waiting; the last leaver returns it to scheduled", () => {
    store.join(a, "patient", IN_WINDOW);
    store.join(a, "doctor", LIVE_AT);
    const afterDoctorLeft = store.leave(a.id, "doctor");
    expect(afterDoctorLeft.status).toBe("waiting");
    expect(afterDoctorLeft.liveAt).toBe(LIVE_AT.getTime()); // first-live kept
    const afterPatientLeft = store.leave(a.id, "patient");
    expect(afterPatientLeft.status).toBe("scheduled");
  });

  it("a room that never went live cannot be ended", () => {
    expectVisitError(() => store.end(a.id, IN_WINDOW), "wrong_state");
    store.join(a, "patient", IN_WINDOW);
    expectVisitError(() => store.end(a.id, LIVE_AT), "wrong_state");
  });

  it("ending a live room stamps endedAt and the duration derives from liveAt", () => {
    store.join(a, "patient", IN_WINDOW);
    store.join(a, "doctor", LIVE_AT);
    const ended = store.end(a.id, END_AT);
    expect(ended.status).toBe("ended");
    expect(ended.endedAt).toBe(END_AT.getTime());
    expectVisitError(() => store.end(a.id, END_AT), "wrong_state");
    expectVisitError(() => store.join(a, "patient", END_AT), "wrong_state");
  });
});

describe("chat", () => {
  let store: VisitRoomStore;
  let a: Appointment;
  beforeEach(() => {
    store = new VisitRoomStore();
    a = onlineAppointment();
  });

  it("validates text: empty and over-long are invalid_message", () => {
    expect(validateChatText("  hello  ")).toBe("hello");
    expectVisitError(() => validateChatText("   "), "invalid_message");
    expectVisitError(() => validateChatText(""), "invalid_message");
    expectVisitError(() => validateChatText("x".repeat(MAX_CHAT_CHARS + 1)), "invalid_message");
    expect(validateChatText("x".repeat(MAX_CHAT_CHARS)).length).toBe(MAX_CHAT_CHARS);
    expectVisitError(() => validateChatText(42), "invalid_message");
  });

  it("chat is closed before anyone joins and after the visit ends", () => {
    expectVisitError(() => store.postMessage(a.id, { id: patient.id, role: "patient" }, "hi", IN_WINDOW), "wrong_state");
    store.join(a, "patient", IN_WINDOW);
    store.join(a, "doctor", LIVE_AT);
    store.end(a.id, END_AT);
    expectVisitError(() => store.postMessage(a.id, { id: patient.id, role: "patient" }, "hi", END_AT), "wrong_state");
  });

  it("messages persist in order with sender identity, and events fire per message", () => {
    const events: string[] = [];
    store.join(a, "patient", IN_WINDOW);
    store.subscribe(a.id, (e) => events.push(e.type));
    const m1 = store.postMessage(a.id, { id: patient.id, role: "patient" as RoomSide }, "سلام دکتر", IN_WINDOW);
    store.join(a, "doctor", LIVE_AT);
    const m2 = store.postMessage(a.id, { id: doctor.id, role: "doctor" as RoomSide }, "سلام، بفرمایید", LIVE_AT);
    const room = store.get(a.id);
    expect(room?.messages.map((m) => m.id)).toEqual([m1.id, m2.id]);
    expect(room?.messages[0].senderRole).toBe("patient");
    expect(room?.messages[1].senderRole).toBe("doctor");
    expect(events).toContain("message");
  });

  it("rooms are isolated per appointment — one room's chat never leaks into another", () => {
    const other = onlineAppointment({ patientId: otherPatient.id });
    store.join(a, "patient", IN_WINDOW);
    store.postMessage(a.id, { id: patient.id, role: "patient" }, "private", IN_WINDOW);
    expect(store.get(other.id)).toBeUndefined();
    expect(store.ensure(other.id).messages).toEqual([]);
  });
});

describe("end-of-visit integration (Phase 5 completion path)", () => {
  it("after the room ends, the doctor completes via completeVisit and the patient reads the prescription + notifications exist", () => {
    // completeVisit (the Phase 5 single path) reads the process-wide
    // appointment store — seed the appointment into it (unique test id,
    // insertSeeded is idempotent).
    const a = onlineAppointment();
    appointmentStore.insertSeeded(a);

    const rooms = new VisitRoomStore();
    rooms.join(a, "patient", IN_WINDOW);
    rooms.join(a, "doctor", LIVE_AT);
    rooms.postMessage(a.id, { id: patient.id, role: "patient" }, "سلام", LIVE_AT);
    rooms.end(a.id, END_AT);

    const result = completeVisit(
      doctor,
      a.id,
      {
        items: [
          {
            name: { fa: "آتورواستاتین", en: "Atorvastatin" },
            dosage: "20 mg",
            instructions: { fa: "شبی یک قرص", en: "One tablet nightly" },
          },
        ],
        notes: { fa: "پیگیری سه ماه دیگر", en: "Follow up in three months" },
      },
      END_AT,
    );
    expect(result.appointment.status).toBe("completed");
    // The patient reads the very prescription the doctor wrote, via the
    // Phase 4 record store; another patient cannot.
    const rx = recordStore.forAppointment(patient.id, a.id);
    expect(rx?.items[0].dosage).toBe("20 mg");
    expect(recordStore.forAppointment(otherPatient.id, a.id)).toBeUndefined();
    expect(recordStore.byAppointment(a.id)?.id).toBe(rx?.id);
    // Phase 5 producers notified the patient about the completion.
    const feed = notificationStore.listForPatient(patient.id);
    expect(feed.some((n) => n.type === "visit_completed" && n.appointmentId === a.id)).toBe(true);
    expect(feed.some((n) => n.type === "prescription_ready" && n.appointmentId === a.id)).toBe(true);
  });

  it("a different doctor cannot complete the visit (not_owner), a foreign doctor hits the tenant wall", () => {
    const a = onlineAppointment();
    appointmentStore.insertSeeded(a);
    try {
      completeVisit(sameClinicDoctor, a.id, undefined, END_AT);
      throw new Error("expected completeVisit to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(BookingError);
      expect((error as BookingError).code).toBe("not_owner");
    }
    expect(() => completeVisit(foreignDoctor, a.id, undefined, END_AT)).toThrowError(/another tenant/);
  });
});
