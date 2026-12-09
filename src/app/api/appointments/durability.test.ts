import { beforeEach, describe, expect, it, vi } from "vitest";
import { appointmentStore, workingSlotsForDay, type Appointment } from "@/lib/booking";
import { dateKeyOf } from "@/lib/dates";
import { VISIT_APPOINTMENT_ID } from "@/lib/patient";
import { getDoctor } from "@/lib/seed";
import { POST as createAppointment, GET as listAppointments } from "./route";
import { POST as cancelAppointment } from "./[id]/cancel/route";
import { POST as rescheduleAppointment } from "./[id]/reschedule/route";
import { POST as completeAppointment } from "../doctor/appointments/[id]/complete/route";

const { getSessionMock, flushMock, refreshMock, isSlotTakenMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  flushMock: vi.fn(),
  refreshMock: vi.fn(),
  // Same rule as the real detector in server/db-sync (its precision is
  // covered there); the route tests only need the branching.
  isSlotTakenMock: vi.fn((error: unknown) => {
    if (typeof error !== "object" || error === null) return false;
    const { code, meta } = error as { code?: unknown; meta?: { target?: unknown } };
    if (code !== "P2002") return false;
    const target = meta?.target;
    if (target === undefined) return true;
    const text = Array.isArray(target) ? target.join(",") : String(target);
    return text.includes("doctorId") || text.includes("no_overlap");
  }),
}));

vi.mock("@/server/auth", () => ({ getSession: getSessionMock }));
vi.mock("@/server/db-sync", () => ({
  flushDbWritesStrict: flushMock,
  refreshAppointmentsForDoctorDay: refreshMock,
  refreshAppointmentsForPatient: refreshMock,
  isSlotTakenPersistError: isSlotTakenMock,
}));

/**
 * Appointment durability (the lost Dec 9 booking): a success response
 * must mean the write is durable in Neon, not just in this instance's
 * memory. These tests drive the real route handlers with a deferred
 * flush — the response must not resolve before the flush does — and
 * with a rejecting flush — the response must be a visible 500.
 *
 * The appointment store is the per-file singleton, so every test
 * takes its own free slot; a slot booked by one test never leaks
 * into the next test's day.
 */

const SARA_ID = "dr-sara-mohammadi";
const PATIENT_ID = "u_patient";
const DOCTOR_ID = "u_doctor";

function patientSession() {
  return { userId: PATIENT_ID, phone: "09120000001", role: "patient" as const, exp: 9999999999 };
}

function doctorSession() {
  return { userId: DOCTOR_ID, phone: "09120000002", role: "doctor" as const, exp: 9999999999 };
}

/** A future working slot for Dr. Sara that no test has taken yet. */
function takeSlot(): { dateKey: string; time: string } {
  const doctor = getDoctor(SARA_ID);
  if (!doctor) throw new Error("seed doctor missing: dr-sara-mohammadi");
  const taken = new Set(appointmentStore.all().map((a) => `${a.dateKey}|${a.time}`));
  for (let offset = 1; offset <= 28; offset++) {
    const day = new Date();
    day.setDate(day.getDate() + offset);
    for (const time of workingSlotsForDay(doctor, day)) {
      const dateKey = dateKeyOf(day);
      if (!taken.has(`${dateKey}|${time}`)) return { dateKey, time };
    }
  }
  throw new Error("no free slot found");
}

function postJson(url: string, body: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function bookSara(): { id: string; dateKey: string; time: string } {
  const slot = takeSlot();
  const appointment = appointmentStore.book({
    patientId: PATIENT_ID,
    doctorId: SARA_ID,
    dateKey: slot.dateKey,
    time: slot.time,
    visitType: "in-person",
  });
  return { id: appointment.id, dateKey: slot.dateKey, time: slot.time };
}

beforeEach(() => {
  getSessionMock.mockReset();
  flushMock.mockReset();
  flushMock.mockResolvedValue(undefined);
  refreshMock.mockReset();
  refreshMock.mockResolvedValue(undefined);
});

describe("POST /api/appointments — create", () => {
  it("does not answer 201 before the persist flush resolves", async () => {
    const slot = takeSlot();
    let resolveFlush!: () => void;
    flushMock.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolveFlush = resolve;
    }));
    getSessionMock.mockResolvedValue(patientSession());
    const responsePromise = createAppointment(
      postJson("/api/appointments", {
        doctorId: SARA_ID,
        date: slot.dateKey,
        time: slot.time,
        visitType: "in-person",
      }),
    );
    await vi.waitFor(() => expect(flushMock).toHaveBeenCalled());
    let settled = false;
    responsePromise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
    resolveFlush();
    const res = await responsePromise;
    expect(res.status).toBe(201);
  });

  it("answers 500 when the persist flush fails", async () => {
    const slot = takeSlot();
    flushMock.mockRejectedValueOnce(new Error("neon down"));
    getSessionMock.mockResolvedValue(patientSession());
    const res = await createAppointment(
      postJson("/api/appointments", {
        doctorId: SARA_ID,
        date: slot.dateKey,
        time: slot.time,
        visitType: "in-person",
      }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error?: string }).error).toBe("persist_failed");
    // The booking never landed: its row must not linger in this
    // instance's memory as a phantom booking.
    expect(appointmentStore.all().some((a) => a.dateKey === slot.dateKey && a.time === slot.time)).toBe(false);
  });

  it("answers 201 once the flush resolves", async () => {
    const slot = takeSlot();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await createAppointment(
      postJson("/api/appointments", {
        doctorId: SARA_ID,
        date: slot.dateKey,
        time: slot.time,
        visitType: "in-person",
      }),
    );
    expect(res.status).toBe(201);
    expect(flushMock).toHaveBeenCalledTimes(1);
  });

  it("reads through Neon before the overlap check", async () => {
    const slot = takeSlot();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await createAppointment(
      postJson("/api/appointments", {
        doctorId: SARA_ID,
        date: slot.dateKey,
        time: slot.time,
        visitType: "in-person",
      }),
    );
    expect(res.status).toBe(201);
    expect(refreshMock).toHaveBeenCalledWith(SARA_ID, slot.dateKey);
  });

  it("answers 409 slot_taken when the durable guard fires, and drops the phantom row", async () => {
    // The stale-store double-booking: this instance's overlap check
    // passed (its cache never saw the other instance's booking), but
    // Neon's no-overlap index rejected the persist — the user gets a
    // clean "taken" answer, not a raw 500, and no durable duplicate
    // exists because the write never landed.
    const slot = takeSlot();
    flushMock.mockRejectedValueOnce({ code: "P2002", meta: { target: ["doctorId", "dateKey", "time"] } });
    getSessionMock.mockResolvedValue(patientSession());
    const res = await createAppointment(
      postJson("/api/appointments", {
        doctorId: SARA_ID,
        date: slot.dateKey,
        time: slot.time,
        visitType: "in-person",
      }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error?: string }).error).toBe("slot_taken");
    expect(appointmentStore.all().some((a) => a.dateKey === slot.dateKey && a.time === slot.time)).toBe(false);
  });
});

describe("GET /api/appointments — list", () => {
  it("reads through Neon before listing the patient's appointments", async () => {
    getSessionMock.mockResolvedValue(patientSession());
    const res = await listAppointments();
    expect(res.status).toBe(200);
    expect(refreshMock).toHaveBeenCalledWith(PATIENT_ID);
  });

  it("never lists the demo visit seed (either filter)", async () => {
    // The seed is a room fixture, not a booking the patient made: it
    // used to sit under the Past filter with a future slot. The room
    // itself still works via its direct URL — the room routes read
    // the store, not this list.
    const futureSlot = takeSlot();
    appointmentStore.insertSeeded({
      id: VISIT_APPOINTMENT_ID,
      patientId: PATIENT_ID,
      doctorId: SARA_ID,
      clinicId: "pars-clinic",
      dateKey: futureSlot.dateKey,
      time: "16:07",
      visitType: "online",
      status: "booked",
      feeToman: 350000,
      paymentStatus: "paid",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const real = bookSara();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await listAppointments();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { appointments: { id: string }[] };
    expect(body.appointments.some((a) => a.id === VISIT_APPOINTMENT_ID)).toBe(false);
    expect(body.appointments.some((a) => a.id === real.id)).toBe(true);
  });

  it("reports the room window per appointment: closed for a past booked online visit", async () => {
    // The patient list hides the join link for a closed room — the list
    // must not offer a link that only leads to the closed page — while
    // a future online visit keeps its link (window "before") and an
    // in-person visit carries no window at all. The past row is
    // inserted directly: book() rightly refuses the past.
    const past: Appointment = {
      id: "appt-room-window-test-past",
      patientId: PATIENT_ID,
      doctorId: SARA_ID,
      clinicId: "pars-clinic",
      dateKey: "2026-12-08",
      time: "16:00",
      visitType: "online",
      status: "booked",
      feeToman: 350000,
      paymentStatus: "paid",
      createdAt: Date.UTC(2026, 11, 8, 12, 0),
      updatedAt: Date.UTC(2026, 11, 8, 12, 0),
    };
    appointmentStore.insertSeeded(past);
    const futureSlot = takeSlot();
    const future = appointmentStore.book({
      patientId: PATIENT_ID,
      doctorId: SARA_ID,
      dateKey: futureSlot.dateKey,
      time: futureSlot.time,
      visitType: "online",
    });
    const inPerson = bookSara();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await listAppointments();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      appointments: { id: string; roomWindow?: "before" | "open" | "closed" }[];
    };
    const byId = new Map(body.appointments.map((a) => [a.id, a]));
    expect(byId.get(past.id)?.roomWindow).toBe("closed");
    expect(byId.get(future.id)?.roomWindow).toBe("before");
    expect(byId.get(inPerson.id)?.roomWindow).toBeUndefined();
  });
});

describe("POST /api/appointments/:id/cancel", () => {
  it("answers 500 when the persist flush fails", async () => {
    const booked = bookSara();
    flushMock.mockRejectedValueOnce(new Error("neon down"));
    getSessionMock.mockResolvedValue(patientSession());
    const res = await cancelAppointment(new Request(`http://localhost/api/appointments/${booked.id}/cancel`, { method: "POST" }), {
      params: Promise.resolve({ id: booked.id }),
    });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error?: string }).error).toBe("persist_failed");
  });

  it("answers 200 once the flush resolves", async () => {
    const booked = bookSara();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await cancelAppointment(new Request(`http://localhost/api/appointments/${booked.id}/cancel`, { method: "POST" }), {
      params: Promise.resolve({ id: booked.id }),
    });
    expect(res.status).toBe(200);
    expect(flushMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/appointments/:id/reschedule", () => {
  it("answers 500 when the persist flush fails", async () => {
    const booked = bookSara();
    const target = takeSlot();
    flushMock.mockRejectedValueOnce(new Error("neon down"));
    getSessionMock.mockResolvedValue(patientSession());
    const res = await rescheduleAppointment(
      postJson(`/api/appointments/${booked.id}/reschedule`, { date: target.dateKey, time: target.time }),
      { params: Promise.resolve({ id: booked.id }) },
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error?: string }).error).toBe("persist_failed");
  });

  it("answers 200 once the flush resolves", async () => {
    const booked = bookSara();
    const target = takeSlot();
    getSessionMock.mockResolvedValue(patientSession());
    const res = await rescheduleAppointment(
      postJson(`/api/appointments/${booked.id}/reschedule`, { date: target.dateKey, time: target.time }),
      { params: Promise.resolve({ id: booked.id }) },
    );
    expect(res.status).toBe(200);
    expect(flushMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/doctor/appointments/:id/complete", () => {
  it("answers 500 when the persist flush fails", async () => {
    const booked = bookSara();
    flushMock.mockRejectedValueOnce(new Error("neon down"));
    getSessionMock.mockResolvedValue(doctorSession());
    const res = await completeAppointment(postJson(`/api/doctor/appointments/${booked.id}/complete`, {}), {
      params: Promise.resolve({ id: booked.id }),
    });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error?: string }).error).toBe("persist_failed");
  });

  it("answers 200 once the flush resolves", async () => {
    const booked = bookSara();
    getSessionMock.mockResolvedValue(doctorSession());
    const res = await completeAppointment(postJson(`/api/doctor/appointments/${booked.id}/complete`, {}), {
      params: Promise.resolve({ id: booked.id }),
    });
    expect(res.status).toBe(200);
    expect(flushMock).toHaveBeenCalledTimes(1);
  });
});
