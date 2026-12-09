import { describe, expect, it } from "vitest";
import { appointmentStore } from "./booking";
import { parseDateKey, slotDateTime } from "./dates";
import { dayAvailability, hasBookingForDay, isWaitingForDay, WaitlistError, WaitlistStore } from "./waitlist";

// Fixed clock: Saturday 2026-12-05 08:00 Tehran — before the morning
// block. Dr. Sara (pars-clinic) works Sat–Wed, 09:00–11:30 in 30-min
// slots → 09:00, 09:30, 10:00, 10:30, 11:00. Friday is off.
//
// The appointment store is a per-file singleton, so each test that
// fills a day uses its OWN date — a filled Saturday must not leak
// into the next test's day.
const SAT = "2026-12-05";
const SUN = "2026-12-06";
const MON = "2026-12-07";
const TUE = "2026-12-08";
const WED = "2026-12-09";
const NEXT_SAT = "2026-12-12";
const NEXT_SUN = "2026-12-13";
const FRI = "2026-12-11";
const at = (time: string): Date => slotDateTime(parseDateKey(SAT) as Date, time);
const NOW = at("08:00");

const SARA_ID = "dr-sara-mohammadi";
const PATIENT = "u_patient";
const OTHER_PATIENT = "u_other_patient";

/** Book every slot of one of Dr. Sara's working days, so it is full. */
function fillDay(dateKey: string, patientId: string): void {
  for (const time of ["09:00", "09:30", "10:00", "10:30", "11:00"]) {
    appointmentStore.book({ patientId, doctorId: SARA_ID, dateKey, time, visitType: "in-person", now: NOW });
  }
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as WaitlistError).code;
  }
  return undefined;
}

describe("waitlist join rules", () => {
  it("refuses to join a day that still has free slots", () => {
    const store = new WaitlistStore();
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: NEXT_SAT, patientId: PATIENT }, NOW))).toBe(
      "slots_available",
    );
  });

  it("refuses a day off, a past day and an unknown doctor", () => {
    const store = new WaitlistStore();
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: FRI, patientId: PATIENT }, NOW))).toBe("not_working_day");
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: "2026-12-04", patientId: PATIENT }, NOW))).toBe("date_in_past");
    expect(codeOf(() => store.join({ doctorId: "dr-nope", dateKey: SAT, patientId: PATIENT }, NOW))).toBe("not_found");
  });

  it("joins a full day, then refuses a duplicate join", () => {
    const store = new WaitlistStore();
    fillDay(SAT, PATIENT);
    const entry = store.join({ doctorId: SARA_ID, dateKey: SAT, patientId: OTHER_PATIENT }, NOW);
    expect(entry.status).toBe("waiting");
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: SAT, patientId: OTHER_PATIENT }, NOW))).toBe(
      "already_waiting",
    );
    expect(store.listWaiting(SARA_ID, SAT)).toHaveLength(1);
  });

  it("refuses a patient who already holds a booking that day", () => {
    const store = new WaitlistStore();
    fillDay(SUN, PATIENT);
    // PATIENT booked all five Sunday slots; they already have the day.
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: SUN, patientId: PATIENT }, NOW))).toBe("already_booked");
  });

  it("reports the pre-checks the calendar uses to disable the join button", () => {
    const store = new WaitlistStore();
    fillDay(NEXT_SAT, PATIENT);
    // PATIENT holds bookings on NEXT_SAT and nobody waits for it yet.
    expect(hasBookingForDay(PATIENT, SARA_ID, NEXT_SAT)).toBe(true);
    expect(hasBookingForDay(OTHER_PATIENT, SARA_ID, NEXT_SAT)).toBe(false);
    expect(isWaitingForDay(PATIENT, SARA_ID, NEXT_SAT)).toBe(false);
    expect(isWaitingForDay(OTHER_PATIENT, SARA_ID, NEXT_SAT)).toBe(false);
    // OTHER_PATIENT joins; the join rule and the pre-check now agree.
    store.join({ doctorId: SARA_ID, dateKey: NEXT_SAT, patientId: OTHER_PATIENT }, NOW);
    expect(store.isWaiting(OTHER_PATIENT, SARA_ID, NEXT_SAT)).toBe(true);
    expect(hasBookingForDay(OTHER_PATIENT, SARA_ID, NEXT_SAT)).toBe(false);
  });
});

describe("waitlist lifecycle", () => {
  it("leaves the queue, and only the owner can leave", () => {
    const store = new WaitlistStore();
    fillDay(MON, PATIENT);
    const entry = store.join({ doctorId: SARA_ID, dateKey: MON, patientId: OTHER_PATIENT }, NOW);
    expect(codeOf(() => store.leave(entry.id, PATIENT))).toBe("not_owner");
    const left = store.leave(entry.id, OTHER_PATIENT);
    expect(left.status).toBe("cancelled");
    expect(store.listForPatient(OTHER_PATIENT)).toHaveLength(0);
    expect(codeOf(() => store.leave(entry.id, OTHER_PATIENT))).toBe("not_found");
  });

  it("marks waiting entries notified, and a booking resolves the entry", () => {
    const store = new WaitlistStore();
    fillDay(TUE, PATIENT);
    const first = store.join({ doctorId: SARA_ID, dateKey: TUE, patientId: OTHER_PATIENT }, NOW);
    const second = store.join({ doctorId: SARA_ID, dateKey: TUE, patientId: "u_third_patient" }, NOW);
    const notified = store.markNotified(store.listWaiting(SARA_ID, TUE), NOW);
    expect(notified.map((e) => e.id)).toEqual([first.id, second.id]);
    expect(notified.every((e) => e.status === "notified")).toBe(true);
    expect(store.listWaiting(SARA_ID, TUE)).toHaveLength(0);
    const booked = store.markBooked(OTHER_PATIENT, SARA_ID, TUE);
    expect(booked?.id).toBe(first.id);
    expect(booked?.status).toBe("booked");
    expect(store.listForPatient(OTHER_PATIENT)).toHaveLength(0);
  });

  it("a full day reports zero free slots to the availability helper", () => {
    fillDay(WED, PATIENT);
    const day = dayAvailability(SARA_ID, WED, NOW);
    expect(day).toEqual({ total: 5, free: 0, hasFutureSlot: true });
    const sunday = dayAvailability(SARA_ID, NEXT_SUN, NOW);
    expect(sunday?.total).toBe(5);
    expect(sunday?.free).toBe(5);
  });
});

describe("day-over gating (the live Dec 9 case)", () => {
  // NEXT_SUN is a working Sunday no other test books. At 16:03 Tehran
  // every slot (09:00–11:00) is past, so the day looks "full" (free 0)
  // with zero bookings — the calendar must treat it as over, not as a
  // day worth queueing for.
  const atDay = (dateKey: string, time: string): Date => slotDateTime(parseDateKey(dateKey) as Date, time);
  const AFTERNOON = atDay(NEXT_SUN, "16:03");

  it("a day whose slots are all past reports free 0 with no future slot", () => {
    expect(dayAvailability(SARA_ID, NEXT_SUN, AFTERNOON)).toEqual({ total: 5, free: 0, hasFutureSlot: false });
  });

  it("refuses to join a day that is over, even with no bookings", () => {
    const store = new WaitlistStore();
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: NEXT_SUN, patientId: OTHER_PATIENT }, AFTERNOON))).toBe(
      "date_in_past",
    );
    expect(store.listWaiting(SARA_ID, NEXT_SUN)).toHaveLength(0);
  });

  it("a patient holding a booking on an over day is refused as already_booked", () => {
    // The live Dec 9 case would have hit this branch if the 11:00
    // booking had been in the serving instance's store: the
    // already_booked check runs before the hasFutureSlot check.
    appointmentStore.book({
      patientId: PATIENT,
      doctorId: SARA_ID,
      dateKey: NEXT_SUN,
      time: "11:00",
      visitType: "in-person",
      now: atDay(NEXT_SUN, "08:00"),
    });
    const store = new WaitlistStore();
    expect(codeOf(() => store.join({ doctorId: SARA_ID, dateKey: NEXT_SUN, patientId: PATIENT }, AFTERNOON))).toBe(
      "already_booked",
    );
  });

  it("a future day still reports a future slot", () => {
    expect(dayAvailability(SARA_ID, NEXT_SUN, NOW)?.hasFutureSlot).toBe(true);
  });
});
