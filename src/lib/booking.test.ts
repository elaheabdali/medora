import { describe, expect, it } from "vitest";
import {
  AppointmentStore,
  BookingError,
  generateAvailableSlots,
  getAvailabilityByDay,
  getDaySlots,
  isWorkingDay,
  workingSlotsForDay,
} from "./booking";
import { getDoctor } from "./seed";
import { parseDateKey, slotDateTime } from "./dates";
import type { Doctor } from "./types";

// Fixed clock: Saturday 2026-12-05 08:00 Tehran — before the morning block.
// dr-sara-mohammadi (pars-clinic) works Sat–Wed, 09:00–11:30 in 30-min
// slots → start times 09:00, 09:30, 10:00, 10:30, 11:00. Friday is off.
// Fixed clocks are built with slotDateTime so they mean Tehran wall
// time in any runner timezone (see lib/dates.ts).
const SAT = "2026-12-05";
const SUN = "2026-12-06";
const FRI = "2026-12-11";
const at = (time: string): Date => slotDateTime(parseDateKey(SAT) as Date, time);
const NOW = at("08:00");

const PATIENT = "u_patient";
const OTHER_PATIENT = "u_other_patient";

function doctor(id: string): Doctor {
  const d = getDoctor(id);
  if (!d) throw new Error(`seed doctor missing: ${id}`);
  return d;
}

function bookSara(store: AppointmentStore, time = "09:00", patientId = PATIENT, dateKey = SAT) {
  return store.book({ patientId, doctorId: "dr-sara-mohammadi", dateKey, time, visitType: "in-person", now: NOW });
}

describe("working hours model", () => {
  it("derives slot start times from the day's working hours", () => {
    expect(workingSlotsForDay(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5))).toEqual([
      "09:00",
      "09:30",
      "10:00",
      "10:30",
      "11:00",
    ]);
  });

  it("a day off has no working hours and no slots", () => {
    const friday = new Date(2026, 11, 11);
    expect(isWorkingDay(doctor("dr-sara-mohammadi"), friday)).toBe(false);
    expect(workingSlotsForDay(doctor("dr-sara-mohammadi"), friday)).toEqual([]);
  });
});

describe("slot generation", () => {
  it("marks every slot of a future working morning available", () => {
    const slots = getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), [], NOW);
    expect(slots).toHaveLength(5);
    expect(slots.every((s) => s.available)).toBe(true);
  });

  it("excludes past slots on the current day", () => {
    const afternoon = at("10:15");
    const slots = getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), [], afternoon);
    const available = slots.filter((s) => s.available).map((s) => s.time);
    expect(available).toEqual(["10:30", "11:00"]);
  });

  it("excludes slots already taken by a booked appointment, but not cancelled ones", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "09:30");
    let slots = getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), store.all(), NOW);
    expect(slots.find((s) => s.time === "09:30")?.available).toBe(false);
    store.cancel(a.id, PATIENT, NOW);
    slots = getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), store.all(), NOW);
    expect(slots.find((s) => s.time === "09:30")?.available).toBe(true);
  });

  it("generates chronologically across days, skipping days off", () => {
    const slots = generateAvailableSlots(doctor("dr-sara-mohammadi"), [], NOW, 8);
    const times = slots.map((s) => s.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(slots.some((s) => s.date.getDay() === 5)).toBe(false); // no Fridays
    expect(slots.every((s) => s.date > NOW)).toBe(true);
  });

  it("reports per-day free/total counts for the calendar", () => {
    const store = new AppointmentStore();
    bookSara(store, "09:00");
    const days = getAvailabilityByDay(doctor("dr-sara-mohammadi"), store.all(), new Date(2026, 11, 5), 3, NOW);
    expect(days.find((d) => d.dateKey === SAT)).toEqual({ dateKey: SAT, total: 5, free: 4 });
    expect(days.some((d) => d.dateKey === FRI)).toBe(false);
  });
});

describe("booking — validation", () => {
  it("books a slot and stamps the tenant (clinic) from the doctor record", () => {
    const store = new AppointmentStore();
    const a = bookSara(store);
    expect(a.status).toBe("booked");
    expect(a.clinicId).toBe("pars-clinic");
    expect(a.patientId).toBe(PATIENT);
  });

  it("rejects an unknown doctor, a bad date and a non-slot time", () => {
    const store = new AppointmentStore();
    expect(() =>
      store.book({ patientId: PATIENT, doctorId: "dr-nobody", dateKey: SAT, time: "09:00", visitType: "online", now: NOW }),
    ).toThrowError(expect.objectContaining({ code: "not_found" }));
    expect(() =>
      store.book({ patientId: PATIENT, doctorId: "dr-sara-mohammadi", dateKey: "2026-13-40", time: "09:00", visitType: "online", now: NOW }),
    ).toThrowError(expect.objectContaining({ code: "invalid_slot" }));
    expect(() => bookSara(store, "09:15")).toThrowError(expect.objectContaining({ code: "invalid_slot" }));
  });

  it("rejects booking on a day off", () => {
    const store = new AppointmentStore();
    expect(() => bookSara(store, "09:00", PATIENT, FRI)).toThrowError(
      expect.objectContaining({ code: "not_working_day" }),
    );
  });

  it("rejects a visit type the doctor does not offer", () => {
    const store = new AppointmentStore();
    // dr-ali-rezaei is in-person only.
    expect(() =>
      store.book({ patientId: PATIENT, doctorId: "dr-ali-rezaei", dateKey: SAT, time: "16:00", visitType: "online", now: NOW }),
    ).toThrowError(expect.objectContaining({ code: "invalid_visit_type" }));
  });

  it("rejects booking a slot in the past", () => {
    const store = new AppointmentStore();
    const lateMorning = at("10:00");
    expect(() =>
      store.book({ patientId: PATIENT, doctorId: "dr-sara-mohammadi", dateKey: SAT, time: "09:00", visitType: "online", now: lateMorning }),
    ).toThrowError(expect.objectContaining({ code: "in_the_past" }));
    // A past *working* day (Wed 2026-12-02) reaches the past check.
    expect(() =>
      store.book({ patientId: PATIENT, doctorId: "dr-sara-mohammadi", dateKey: "2026-12-02", time: "09:00", visitType: "online", now: NOW }),
    ).toThrowError(expect.objectContaining({ code: "in_the_past" }));
  });
});

describe("booking — overlap prevention", () => {
  it("a second booking of the same slot fails with slot_taken, whoever asks", () => {
    const store = new AppointmentStore();
    bookSara(store, "10:00");
    expect(() => bookSara(store, "10:00")).toThrowError(expect.objectContaining({ code: "slot_taken" }));
    expect(() => bookSara(store, "10:00", OTHER_PATIENT)).toThrowError(
      expect.objectContaining({ code: "slot_taken" }),
    );
    // A neighbouring slot is unaffected.
    expect(bookSara(store, "10:30", OTHER_PATIENT).status).toBe("booked");
  });

  it("concurrency: parallel attempts on one slot — exactly one wins", async () => {
    const store = new AppointmentStore();
    const attempts = Array.from({ length: 8 }, (_, i) =>
      (async () => {
        // Simulate requests that arrive together and interleave before
        // hitting the store's synchronous check-and-set.
        await new Promise((resolve) => setTimeout(resolve, 0));
        return store.book({
          patientId: `patient-${i}`,
          doctorId: "dr-sara-mohammadi",
          dateKey: SUN,
          time: "09:00",
          visitType: "online",
          now: NOW,
        });
      })(),
    );
    const results = await Promise.allSettled(attempts);
    const winners = results.filter((r) => r.status === "fulfilled");
    const losers = results.filter((r) => r.status === "rejected");
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(7);
    for (const loser of losers) {
      expect((loser as PromiseRejectedResult).reason).toBeInstanceOf(BookingError);
      expect(((loser as PromiseRejectedResult).reason as BookingError).code).toBe("slot_taken");
    }
    const bookedForSlot = store
      .all()
      .filter((a) => a.doctorId === "dr-sara-mohammadi" && a.dateKey === SUN && a.time === "09:00" && a.status === "booked");
    expect(bookedForSlot).toHaveLength(1);
  });
});

describe("lifecycle — cancel", () => {
  it("cancelling frees the slot for another patient", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "11:00");
    store.cancel(a.id, PATIENT, NOW);
    expect(store.getById(a.id)?.status).toBe("cancelled");
    expect(bookSara(store, "11:00", OTHER_PATIENT).status).toBe("booked");
  });

  it("only the owner can cancel; unknown ids and double-cancels are rejected", () => {
    const store = new AppointmentStore();
    const a = bookSara(store);
    expect(() => store.cancel(a.id, OTHER_PATIENT, NOW)).toThrowError(expect.objectContaining({ code: "not_owner" }));
    expect(() => store.cancel("appt-nope", PATIENT, NOW)).toThrowError(expect.objectContaining({ code: "not_found" }));
    store.cancel(a.id, PATIENT, NOW);
    expect(() => store.cancel(a.id, PATIENT, NOW)).toThrowError(
      expect.objectContaining({ code: "already_cancelled" }),
    );
  });

  it("a past appointment cannot be cancelled", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "09:00");
    const after = at("12:00");
    expect(() => store.cancel(a.id, PATIENT, after)).toThrowError(
      expect.objectContaining({ code: "appointment_past" }),
    );
  });
});

describe("lifecycle — reschedule", () => {
  it("moves the appointment: new slot claimed, old slot freed, same record", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "09:00");
    const moved = store.reschedule(a.id, PATIENT, { dateKey: SUN, time: "10:00" }, NOW);
    expect(moved.id).toBe(a.id);
    expect(moved.dateKey).toBe(SUN);
    expect(moved.time).toBe("10:00");
    expect(moved.status).toBe("booked");
    // Old slot is free again; new slot is taken.
    expect(bookSara(store, "09:00", OTHER_PATIENT).status).toBe("booked");
    expect(() => bookSara(store, "10:00", OTHER_PATIENT, SUN)).toThrowError(
      expect.objectContaining({ code: "slot_taken" }),
    );
  });

  it("a failed reschedule (target taken) leaves the original booking untouched", () => {
    const store = new AppointmentStore();
    const mine = bookSara(store, "09:00");
    bookSara(store, "09:30", OTHER_PATIENT);
    expect(() => store.reschedule(mine.id, PATIENT, { dateKey: SAT, time: "09:30" }, NOW)).toThrowError(
      expect.objectContaining({ code: "slot_taken" }),
    );
    const after = store.getById(mine.id);
    expect(after?.dateKey).toBe(SAT);
    expect(after?.time).toBe("09:00");
    expect(after?.status).toBe("booked");
  });

  it("reschedule enforces ownership, past and cancelled rules", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "09:00");
    expect(() => store.reschedule(a.id, OTHER_PATIENT, { dateKey: SUN, time: "10:00" }, NOW)).toThrowError(
      expect.objectContaining({ code: "not_owner" }),
    );
    const after = at("12:00");
    expect(() => store.reschedule(a.id, PATIENT, { dateKey: SUN, time: "10:00" }, after)).toThrowError(
      expect.objectContaining({ code: "appointment_past" }),
    );
    store.cancel(a.id, PATIENT, NOW);
    expect(() => store.reschedule(a.id, PATIENT, { dateKey: SUN, time: "10:00" }, NOW)).toThrowError(
      expect.objectContaining({ code: "already_cancelled" }),
    );
  });

  it("rescheduling to the same slot is a no-op", () => {
    const store = new AppointmentStore();
    const a = bookSara(store, "09:00");
    const same = store.reschedule(a.id, PATIENT, { dateKey: SAT, time: "09:00" }, NOW);
    expect(same.status).toBe("booked");
    expect(store.all()).toHaveLength(1);
  });
});

describe("ownership and tenant isolation on appointments", () => {
  it("patients only ever list their own appointments", () => {
    const store = new AppointmentStore();
    bookSara(store, "09:00", PATIENT);
    bookSara(store, "09:30", OTHER_PATIENT);
    expect(store.listForPatient(PATIENT).map((a) => a.time)).toEqual(["09:00"]);
    expect(store.listForPatient(OTHER_PATIENT).map((a) => a.time)).toEqual(["09:30"]);
  });

  it("appointments are tenant-scoped by the doctor's clinic", () => {
    const store = new AppointmentStore();
    bookSara(store, "09:00"); // pars-clinic
    // dr-amir-naderi is sina-clinic, works Sat–Thu evenings.
    store.book({ patientId: PATIENT, doctorId: "dr-amir-naderi", dateKey: SAT, time: "16:00", visitType: "in-person", now: NOW });
    const pars = store.listForClinic("pars-clinic");
    const sina = store.listForClinic("sina-clinic");
    expect(pars).toHaveLength(1);
    expect(pars[0].doctorId).toBe("dr-sara-mohammadi");
    expect(sina).toHaveLength(1);
    expect(sina[0].doctorId).toBe("dr-amir-naderi");
    expect(store.listForClinic("mehr-clinic")).toEqual([]);
  });
});

describe("read-through merge (refresh) and phantom drop", () => {
  // Two-store simulation: store A is the instance that took the
  // booking (its rows are what Neon holds), store B is a stale
  // instance that booted before it — B only learns the booking when
  // a read-through merges the durable rows into it.
  function neonCopy(a: ReturnType<AppointmentStore["book"]>): ReturnType<AppointmentStore["book"]> {
    return { ...a };
  }

  it("refresh adds a row the cache never saw, so the slot reads taken", () => {
    const fresh = new AppointmentStore();
    const booked = bookSara(fresh, "09:00");
    const stale = new AppointmentStore();
    expect(getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), stale.all(), NOW)[0].available).toBe(true);
    stale.refresh(neonCopy(booked));
    const slots = getDaySlots(doctor("dr-sara-mohammadi"), new Date(2026, 11, 5), stale.all(), NOW);
    expect(slots[0]).toEqual({ time: "09:00", available: false });
    expect(stale.listForPatient(PATIENT)).toHaveLength(1);
  });

  it("refresh replaces a stale cached row only with a newer durable copy", () => {
    const store = new AppointmentStore();
    const booked = bookSara(store, "09:00");
    const cancelledNewer = { ...booked, status: "cancelled" as const, updatedAt: booked.updatedAt + 1000 };
    store.refresh(cancelledNewer);
    expect(store.getById(booked.id)?.status).toBe("cancelled");
    // An older durable copy must not resurrect a fresher in-memory
    // change: the in-memory cancellation above is newer than this row.
    const bookedOlder = { ...booked, status: "booked" as const, updatedAt: booked.updatedAt };
    store.refresh(bookedOlder);
    expect(store.getById(booked.id)?.status).toBe("cancelled");
  });

  it("refresh never triggers a write-through", () => {
    const store = new AppointmentStore();
    const onWrite = { calls: 0 };
    store.onWrite = () => {
      onWrite.calls += 1;
    };
    const booked = bookSara(new AppointmentStore(), "09:00");
    store.refresh(neonCopy(booked));
    expect(onWrite.calls).toBe(0);
    expect(store.all()).toHaveLength(1);
  });

  it("drop removes a phantom row without a write-through", () => {
    const store = new AppointmentStore();
    const onWrite = { calls: 0 };
    store.onWrite = () => {
      onWrite.calls += 1;
    };
    const booked = bookSara(store, "09:00");
    expect(store.all()).toHaveLength(1);
    store.drop(booked.id);
    expect(store.all()).toHaveLength(0);
    expect(store.getById(booked.id)).toBeUndefined();
    // book() fired the hook once; the drop must not fire it again.
    expect(onWrite.calls).toBe(1);
    store.drop("no-such-id");
    expect(onWrite.calls).toBe(1);
  });
});
