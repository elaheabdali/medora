import { describe, expect, it } from "vitest";
import type { Appointment } from "../lib/booking";
import { findUserById, type User } from "../lib/users";
import { visitRoomStore } from "../lib/visit";
import { presentRoom, type RoomContext } from "./visit-api";

/**
 * PresentRoom window reporting (slot-end follow-up).
 *
 * The appointment is Dr. Sara's 16:00 online slot on 2026-12-08 — its
 * 30-minute slot ended at 16:30 Tehran, which is in the past for every
 * run of this suite, so `roomWindow` on its own reports "closed" and
 * only the in-progress override can report "open".
 */

const patient = findUserById("u_patient") as User;

let counter = 0;
function roomContext(status: Appointment["status"]): RoomContext {
  counter += 1;
  const appointment: Appointment = {
    id: `appt-visit-api-test-${counter}`,
    patientId: patient.id,
    doctorId: "dr-sara-mohammadi",
    clinicId: "pars-clinic",
    dateKey: "2026-12-08",
    time: "16:00",
    visitType: "online",
    status,
    feeToman: 350000,
    paymentStatus: "paid",
    createdAt: Date.UTC(2026, 11, 8, 12, 0),
    updatedAt: Date.UTC(2026, 11, 8, 12, 0),
  };
  return { user: patient, side: "patient", appointment };
}

describe("presentRoom closedReason", () => {
  it("a booked appointment past its slot end reports slot_ended", () => {
    const ctx = roomContext("booked");
    const presented = presentRoom(ctx);
    expect(presented.window).toBe("closed");
    expect(presented.closedReason).toBe("slot_ended");
  });

  it("a completed or cancelled appointment reports resolved", () => {
    expect(presentRoom(roomContext("completed")).closedReason).toBe("resolved");
    expect(presentRoom(roomContext("cancelled")).closedReason).toBe("resolved");
  });

  it("an in-progress visit past the slot end reports no closed reason", () => {
    const ctx = roomContext("booked");
    // The patient joined at 15:50 Tehran, so the room is waiting.
    visitRoomStore.join(ctx.appointment, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20)));
    const presented = presentRoom(ctx);
    expect(presented.window).toBe("open");
    expect(presented.closedReason).toBeUndefined();
  });
});

describe("presentRoom window", () => {
  it("an in-progress visit reports open past the slot end", () => {
    const ctx = roomContext("booked");
    // The patient joined at 15:50 Tehran, so the room is waiting.
    visitRoomStore.join(ctx.appointment, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20)));
    expect(presentRoom(ctx).window).toBe("open");
  });

  it("a resolved appointment reports closed even while the room waits", () => {
    const ctx = roomContext("booked");
    visitRoomStore.join(ctx.appointment, "patient", new Date(Date.UTC(2026, 11, 8, 12, 20)));
    expect(presentRoom({ ...ctx, appointment: { ...ctx.appointment, status: "completed" } }).window).toBe(
      "closed",
    );
    expect(presentRoom({ ...ctx, appointment: { ...ctx.appointment, status: "cancelled" } }).window).toBe(
      "closed",
    );
  });
});
