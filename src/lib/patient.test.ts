import { describe, expect, it } from "vitest";
import { appointmentStore } from "./booking";
import { addDays, dateKeyOf, jalaliToIso, parseDateKey, slotDateTime } from "./dates";
import {
  MedicalDocumentStore,
  NotificationStore,
  PatientProfileStore,
  RecordStore,
  appointmentInstant,
  dataUrlByteSize,
  formatSseEvent,
  isPastAppointment,
  isUpcomingAppointment,
  upcomingAppointments,
  validateDocument,
  validateNationalCode,
  validateProfilePatch,
  VISIT_APPOINTMENT_ID,
  type PatientProfile,
} from "./patient";
import { ensureUpcomingReminder, ensureVisitSeed, notifyAppointmentEvent } from "./patient-seed";
import { getDoctor } from "./seed";

const PATIENT = "u_patient";
const OTHER = "u_other_patient";

const baseProfile: PatientProfile = {
  patientId: PATIENT,
  fullName: { fa: "نگار کریمی", en: "Negar Karimi" },
  nationalCode: "0012345679",
  birthDate: "1994-05-17",
  gender: "female",
  bloodType: "O+",
  allergies: "",
  medicalNotes: "",
};

function pngDataUrl(text = "hello"): { dataUrl: string; size: number } {
  const bytes = Buffer.from(text);
  return { dataUrl: `data:image/png;base64,${bytes.toString("base64")}`, size: bytes.length };
}

describe("national code checksum", () => {
  it("accepts a checksum-valid code", () => {
    expect(validateNationalCode("0012345679")).toBe(true);
  });
  it("rejects a wrong check digit", () => {
    expect(validateNationalCode("0012345678")).toBe(false);
  });
  it("rejects repeated digits and malformed codes", () => {
    expect(validateNationalCode("1111111111")).toBe(false);
    expect(validateNationalCode("123")).toBe(false);
    expect(validateNationalCode("001234567a")).toBe(false);
  });
});

describe("profile validation + store", () => {
  it("flags an invalid national code in a patch", () => {
    expect(validateProfilePatch({ nationalCode: "0012345678" })).toBe("invalid_national_code");
  });
  it("flags a future or impossible birth date", () => {
    const now = new Date(2026, 11, 6);
    expect(validateProfilePatch({ birthDate: "2999-01-01" }, now)).toBe("invalid_birth_date");
    expect(validateProfilePatch({ birthDate: "2026-02-31" }, now)).toBe("invalid_birth_date");
  });
  it("accepts a Jalali-picked birth date and rejects a future one", () => {
    const now = new Date(2026, 11, 6);
    // 27 Ordibehesht 1373 picked in the FA form converts to the seed's ISO key.
    expect(validateProfilePatch({ birthDate: jalaliToIso(1373, 2, 27) ?? "" }, now)).toBeUndefined();
    // 1 Farvardin 1450 is far in the future in either calendar.
    expect(validateProfilePatch({ birthDate: jalaliToIso(1450, 1, 1) ?? "" }, now)).toBe("invalid_birth_date");
  });
  it("flags an unknown blood type and accepts a valid patch", () => {
    expect(validateProfilePatch({ bloodType: "X+" as never })).toBe("invalid_input");
    expect(validateProfilePatch({ bloodType: "AB-", allergies: "Penicillin" })).toBeUndefined();
  });
  it("update persists and is reflected on re-read", () => {
    const store = new PatientProfileStore();
    store.seed(baseProfile);
    const updated = store.update(PATIENT, { bloodType: "A+", allergies: "Dust" });
    expect(updated.bloodType).toBe("A+");
    expect(store.get(PATIENT)?.allergies).toBe("Dust");
  });
  it("update rejects an invalid national code and unknown patients", () => {
    const store = new PatientProfileStore();
    store.seed(baseProfile);
    expect(() => store.update(PATIENT, { nationalCode: "0012345678" })).toThrowError(
      expect.objectContaining({ code: "invalid_national_code" }),
    );
    expect(() => store.update("nobody", { allergies: "x" })).toThrowError(expect.objectContaining({ code: "not_found" }));
  });
});

describe("document validation + store", () => {
  it("validates mime, size and emptiness", () => {
    expect(validateDocument({ mime: "image/png", size: 100 })).toBeUndefined();
    expect(validateDocument({ mime: "text/plain", size: 100 })).toBe("unsupported_type");
    expect(validateDocument({ mime: "application/pdf", size: 2 * 1024 * 1024 + 1 })).toBe("file_too_large");
    expect(validateDocument({ mime: "image/png", size: 0 })).toBe("empty_file");
  });
  it("adds a valid document and lists it for its owner only", () => {
    const store = new MedicalDocumentStore();
    const { dataUrl, size } = pngDataUrl();
    const doc = store.add({ patientId: PATIENT, kind: "lab", name: "cbc.png", mime: "image/png", size, dataUrl });
    expect(doc.id).toBeTruthy();
    expect(store.listForPatient(PATIENT)).toHaveLength(1);
    expect(store.listForPatient(OTHER)).toHaveLength(0);
  });
  it("rejects a data URL that does not match the declared mime or size", () => {
    const store = new MedicalDocumentStore();
    const { dataUrl, size } = pngDataUrl();
    expect(() =>
      store.add({ patientId: PATIENT, kind: "lab", name: "x.pdf", mime: "application/pdf", size, dataUrl }),
    ).toThrowError(expect.objectContaining({ code: "data_url_mismatch" }));
    expect(() =>
      store.add({ patientId: PATIENT, kind: "lab", name: "x.png", mime: "image/png", size: size + 5000, dataUrl }),
    ).toThrowError(expect.objectContaining({ code: "size_mismatch" }));
  });
  it("delete is owner-only and removes the document", () => {
    const store = new MedicalDocumentStore();
    const { dataUrl, size } = pngDataUrl();
    const doc = store.add({ patientId: PATIENT, kind: "other", name: "note.png", mime: "image/png", size, dataUrl });
    expect(() => store.remove(doc.id, OTHER)).toThrowError(expect.objectContaining({ code: "not_owner" }));
    expect(() => store.remove("doc-missing", PATIENT)).toThrowError(expect.objectContaining({ code: "not_found" }));
    store.remove(doc.id, PATIENT);
    expect(store.listForPatient(PATIENT)).toHaveLength(0);
  });
  it("dataUrlByteSize approximates the decoded payload size", () => {
    const { dataUrl, size } = pngDataUrl("12345678");
    expect(Math.abs(dataUrlByteSize(dataUrl) - size)).toBeLessThanOrEqual(2);
  });
});

describe("record store access", () => {
  it("returns a prescription only to the patient who owns the visit", () => {
    const store = new RecordStore();
    store.seed({
      id: "rx-1",
      appointmentId: "appt-1",
      patientId: PATIENT,
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      items: [{ name: { fa: "دارو", en: "Drug" }, dosage: "10 mg", instructions: { fa: "روزی یک بار", en: "Once daily" } }],
      notes: { fa: "", en: "" },
      issuedAt: 1,
    });
    expect(store.forAppointment(PATIENT, "appt-1")?.id).toBe("rx-1");
    expect(store.forAppointment(OTHER, "appt-1")).toBeUndefined();
    expect(store.listForPatient(OTHER)).toHaveLength(0);
  });
});

describe("notification store", () => {
  it("isolates feeds per patient and counts unread", () => {
    const store = new NotificationStore();
    store.add({ patientId: PATIENT, type: "appointment_booked", title: { fa: "الف", en: "A" }, body: { fa: "", en: "" } });
    store.add({ patientId: OTHER, type: "appointment_booked", title: { fa: "ب", en: "B" }, body: { fa: "", en: "" } });
    expect(store.listForPatient(PATIENT)).toHaveLength(1);
    expect(store.countUnread(PATIENT)).toBe(1);
    expect(store.listForPatient(OTHER)[0].title.en).toBe("B");
  });
  it("collapses duplicate next-appointment reminders to one (cross-instance copies)", () => {
    // A stale serverless instance can mint a second copy of a
    // reminder another instance already persisted (each copy gets
    // its own id), so the store can hold several identical reminders
    // for one appointment. The feed must still show each reminder
    // once, and the unread badge must agree with the list.
    const store = new NotificationStore();
    const reminder = { type: "appointment_reminder" as const, appointmentId: "appt-1", title: { fa: "", en: "" }, body: { fa: "", en: "" } };
    store.add({ patientId: PATIENT, ...reminder });
    store.add({ patientId: PATIENT, ...reminder });
    store.add({ patientId: PATIENT, type: "appointment_reminder", appointmentId: "appt-2", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    // A different type for the same appointment is a different event.
    store.add({ patientId: PATIENT, type: "appointment_booked", appointmentId: "appt-1", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    expect(store.listForPatient(PATIENT)).toHaveLength(3);
    expect(store.countUnread(PATIENT)).toBe(3);
  });
  it("markRead handles one, all, and never touches another patient's items", () => {
    const store = new NotificationStore();
    const mine = store.add({ patientId: PATIENT, type: "appointment_booked", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    store.add({ patientId: PATIENT, type: "appointment_cancelled", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    const theirs = store.add({ patientId: OTHER, type: "appointment_booked", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    expect(store.markRead(PATIENT, mine.id)).toBe(1);
    expect(store.countUnread(PATIENT)).toBe(1);
    expect(store.markRead(PATIENT)).toBe(1);
    expect(store.countUnread(PATIENT)).toBe(0);
    expect(store.listForPatient(OTHER).find((n) => n.id === theirs.id)?.read).toBe(false);
  });
  it("pushes new notifications to subscribers of that patient only", () => {
    const store = new NotificationStore();
    const received: string[] = [];
    const unsubscribe = store.subscribe(PATIENT, (n) => received.push(n.id));
    store.subscribe(OTHER, (n) => received.push(`other:${n.id}`));
    const added = store.add({ patientId: PATIENT, type: "appointment_reminder", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    expect(received).toEqual([added.id]);
    unsubscribe();
    store.add({ patientId: PATIENT, type: "appointment_reminder", title: { fa: "", en: "" }, body: { fa: "", en: "" } });
    expect(received).toHaveLength(1);
  });
  it("formatSseEvent produces a data frame", () => {
    expect(formatSseEvent({ type: "init" })).toBe('data: {"type":"init"}\n\n');
  });
});

describe("booking lifecycle → notifications (shared stores)", () => {
  /** First free future slot for Sara Mohammadi, found via her real schedule. */
  function nextFreeSlot(): { dateKey: string; time: string } {
    const doctor = getDoctor("dr-sara-mohammadi");
    if (!doctor) throw new Error("seed doctor missing");
    const taken = new Set(
      appointmentStore
        .all()
        .filter((a) => a.doctorId === doctor.id && a.status === "booked")
        .map((a) => `${a.dateKey}|${a.time}`),
    );
    for (let offset = 1; offset <= 21; offset++) {
      const day = addDays(new Date(), offset);
      const schedule = doctor.weeklySchedule.find((s) => s.weekday === day.getDay());
      if (!schedule) continue;
      for (const time of schedule.slots) {
        if (!taken.has(`${dateKeyOf(day)}|${time}`)) return { dateKey: dateKeyOf(day), time };
      }
    }
    throw new Error("no free slot in the next 3 weeks");
  }

  it("booking emits a feed notification for the booking patient only", () => {
    const slot = nextFreeSlot();
    const appointment = appointmentStore.book({
      patientId: PATIENT,
      doctorId: "dr-sara-mohammadi",
      dateKey: slot.dateKey,
      time: slot.time,
      visitType: "online",
    });
    const notification = notifyAppointmentEvent("appointment_booked", appointment);
    expect(notification.patientId).toBe(PATIENT);
    expect(notification.type).toBe("appointment_booked");
    // Cleanup so other tests/smoke flows see a tidy store within this file.
    appointmentStore.cancel(appointment.id, PATIENT, new Date(2000, 0, 1));
  });

  it("the upcoming-appointment reminder is delivered exactly once", () => {
    const slot = nextFreeSlot();
    const appointment = appointmentStore.book({
      patientId: PATIENT,
      doctorId: "dr-sara-mohammadi",
      dateKey: slot.dateKey,
      time: slot.time,
      visitType: "in-person",
    });
    const first = ensureUpcomingReminder(PATIENT);
    expect(first?.type).toBe("appointment_reminder");
    expect(first?.appointmentId).toBe(appointment.id);
    expect(ensureUpcomingReminder(PATIENT)).toBeUndefined();
    appointmentStore.cancel(appointment.id, PATIENT, new Date(2000, 0, 1));
  });

  it("the reminder is for the next real booking, never for the demo visit seed", () => {
    // The panel re-seeds appt-seed-visit ~5 minutes ahead on every
    // render; without the exclusion the reminder would be for the
    // room fixture instead of the patient's next real appointment.
    ensureVisitSeed();
    const slot = nextFreeSlot();
    const appointment = appointmentStore.book({
      patientId: PATIENT,
      doctorId: "dr-sara-mohammadi",
      dateKey: slot.dateKey,
      time: slot.time,
      visitType: "in-person",
    });
    const reminder = ensureUpcomingReminder(PATIENT);
    expect(reminder?.appointmentId).toBe(appointment.id);
    appointmentStore.cancel(appointment.id, PATIENT, new Date(2000, 0, 1));
  });
});

describe("upcoming appointments — Tehran-anchored", () => {
  // The live Dec 9 case: an 11:00 Tehran appointment still counted as
  // "upcoming" at 15:58 Tehran because the dashboard built the slot
  // instant with browser-local setHours(). Slot times are Tehran wall
  // time, so the instant must come from slotDateTime() — the same
  // helper the booking engine uses. These tests pin the instant with
  // slotDateTime, so they mean Tehran wall time in any runner
  // timezone (the suite runs under UTC, New York and Tehran).
  const DAY = "2026-12-09";
  const at = (time: string): Date => slotDateTime(parseDateKey(DAY) as Date, time);
  const view = (time: string, status = "booked") => ({
    id: `appt-${time}`,
    date: DAY,
    time,
    visitType: "in-person" as const,
    status: status as "booked" | "cancelled" | "completed",
  });

  it("anchors the slot instant to Tehran, not the runner's timezone", () => {
    // 11:00 Tehran is 07:30 UTC. A browser-local 11:00 in New York
    // (16:00 UTC) would be five hours late; slotDateTime is not.
    const instant = appointmentInstant(view("11:00"));
    expect(instant?.toISOString()).toBe("2026-12-09T07:30:00.000Z");
  });

  it("excludes a morning appointment once its Tehran slot has passed", () => {
    // 15:58 Tehran on Dec 9: the 11:00 visit is over, the 17:30 one
    // (if it existed) would still be ahead — here only the 11:00 row.
    const list = [view("11:00"), view("09:00")];
    expect(upcomingAppointments(list, at("15:58"))).toHaveLength(0);
    expect(upcomingAppointments(list, at("08:00")).map((a) => a.time)).toEqual(["09:00", "11:00"]);
  });

  it("keeps only booked appointments, soonest first", () => {
    const list = [view("11:00", "cancelled"), view("10:30"), view("09:00", "completed"), view("10:00")];
    expect(upcomingAppointments(list, at("08:00")).map((a) => a.time)).toEqual(["10:00", "10:30"]);
  });

  it("returns undefined for a bad date key instead of guessing", () => {
    expect(appointmentInstant({ date: "not-a-date", time: "11:00", status: "booked" })).toBeUndefined();
    expect(upcomingAppointments([{ date: "not-a-date", time: "11:00", status: "booked" }], at("08:00"))).toHaveLength(0);
  });

  it("excludes the demo visit seed from the upcoming count", () => {
    // The live Dec 9 case: the panel re-seeds appt-seed-visit on
    // every render, ~5 minutes ahead, so without this the dashboard
    // counted a phantom third upcoming appointment (and posed the
    // room fixture as the patient's next visit).
    const seed = { id: "appt-seed-visit", date: DAY, time: "16:07", status: "booked" as const };
    const real = [view("09:00"), view("11:00")];
    // At 08:00 all three are ahead — only the two real ones count.
    const upcoming = upcomingAppointments([seed, ...real], at("08:00"));
    expect(upcoming.map((a) => a.time)).toEqual(["09:00", "11:00"]);
    // With only the seed in the future, there is no upcoming visit.
    expect(upcomingAppointments([seed], at("15:58"))).toHaveLength(0);
  });

  it("marks the slot past once its Tehran time has passed (MyAppointments isPast)", () => {
    // The live Dec 9 case, same bug class as the dashboard: an 11:00
    // Tehran appointment was still actionable at 15:58 Tehran because
    // MyAppointments built the instant with browser-local setHours().
    // 11:00 Tehran is 07:30 UTC; a local 11:00 in a browser west of
    // Tehran (e.g. New York, 16:00 UTC) would still be in the future
    // at 15:58 Tehran. isPastAppointment anchors to Tehran, so it is
    // past here in any runner timezone.
    expect(isPastAppointment(view("11:00"), at("15:58"))).toBe(true);
    expect(isPastAppointment(view("17:30"), at("15:58"))).toBe(false);
    expect(isPastAppointment(view("11:00"), at("10:59"))).toBe(false);
    expect(isPastAppointment(view("11:00"), at("11:00"))).toBe(true);
    // A bad date key stays past, as before — it hides the actions.
    expect(isPastAppointment({ date: "not-a-date", time: "11:00", status: "booked" }, at("15:58"))).toBe(true);
  });

  it("isUpcomingAppointment: booked/checked-in and ahead, nothing else (appointments filter)", () => {
    // Phase 11: the Upcoming / Past filter is this predicate. A
    // cancelled or completed visit is past even when its slot is
    // still ahead; a checked-in visit still counts as upcoming.
    const list = [
      view("09:00"),
      { ...view("10:00"), status: "checked_in" },
      view("11:00", "cancelled"),
      view("12:00", "completed"),
      view("13:00"),
    ];
    expect(list.filter((a) => isUpcomingAppointment(a, at("08:00"))).map((a) => a.time)).toEqual([
      "09:00",
      "10:00",
      "13:00",
    ]);
    // Once the slot passes, even a booked visit is past.
    expect(isUpcomingAppointment(view("09:00"), at("09:00"))).toBe(false);
    expect(isUpcomingAppointment(view("09:00"), at("08:59"))).toBe(true);
    // The demo visit seed is a room fixture, not a booking — it never
    // counts as upcoming, even with a future slot.
    expect(
      isUpcomingAppointment(
        { id: VISIT_APPOINTMENT_ID, date: DAY, time: "16:07", status: "booked" },
        at("08:00"),
      ),
    ).toBe(false);
  });
});
