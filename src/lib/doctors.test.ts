import { describe, expect, it } from "vitest";
import { appointmentStore, type Appointment } from "./booking";
import { filterDoctors, filtersToQuery, getAvailableSlots, getEarliestSlot, parseFilters, searchDoctors, sortDoctors } from "./doctors";
import { parseDateKey, slotDateTime } from "./dates";
import { reviewStore } from "./reviews";
import { DOCTORS } from "./seed";
import { EMPTY_FILTERS, type DoctorFilters } from "./types";

// Fixed "now": Saturday 2026-12-05 08:00 Tehran — before any morning slot.
// Built with slotDateTime so it means Tehran wall time in any runner
// timezone (see lib/dates.ts).
const NOW = slotDateTime(parseDateKey("2026-12-05") as Date, "08:00");

const withFilters = (partial: Partial<DoctorFilters>): DoctorFilters => ({ ...EMPTY_FILTERS, ...partial });

describe("filterDoctors", () => {
  it("returns every doctor with empty filters", () => {
    expect(filterDoctors(DOCTORS, EMPTY_FILTERS)).toHaveLength(DOCTORS.length);
  });

  it("filters by specialty", () => {
    const result = filterDoctors(DOCTORS, withFilters({ specialty: "cardiology" }));
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((d) => d.specialtyId === "cardiology")).toBe(true);
  });

  it("filters by city", () => {
    const result = filterDoctors(DOCTORS, withFilters({ city: "tehran" }));
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((d) => d.cityId === "tehran")).toBe(true);
  });

  it("filters by insurance", () => {
    const result = filterDoctors(DOCTORS, withFilters({ insurance: "tamin" }));
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((d) => d.insurances.includes("tamin"))).toBe(true);
  });

  it("filters by visit type", () => {
    const online = filterDoctors(DOCTORS, withFilters({ visitType: "online" }));
    expect(online.length).toBeGreaterThan(0);
    expect(online.every((d) => d.visitTypes.includes("online"))).toBe(true);
    const inPerson = filterDoctors(DOCTORS, withFilters({ visitType: "in-person" }));
    expect(inPerson.every((d) => d.visitTypes.includes("in-person"))).toBe(true);
  });

  it("searches by doctor name in both languages", () => {
    expect(filterDoctors(DOCTORS, withFilters({ q: "Mohammadi" })).map((d) => d.id)).toContain("dr-sara-mohammadi");
    expect(filterDoctors(DOCTORS, withFilters({ q: "محمدی" })).map((d) => d.id)).toContain("dr-sara-mohammadi");
  });

  it("searches by clinic name", () => {
    const result = filterDoctors(DOCTORS, withFilters({ q: "Pars" }));
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((d) => d.clinicId === "pars-clinic")).toBe(true);
  });

  it("combines filters (specialty + city + visit type)", () => {
    const result = filterDoctors(
      DOCTORS,
      withFilters({ specialty: "pediatrics", city: "tehran", visitType: "online" }),
    );
    expect(result.map((d) => d.id)).toEqual(["dr-fatemeh-nouri"]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterDoctors(DOCTORS, withFilters({ q: "no-such-doctor-xyz" }))).toEqual([]);
  });
});

describe("sortDoctors", () => {
  it("sorts by the live review aggregate, unreviewed doctors last", () => {
    // Real reviews only: Dr. Sara averages 5.0 (two 5★ visits), Dr.
    // Ali averages 3.0 (one 3★ visit); every other seeded doctor has
    // no reviews yet, so they sort after both.
    let n = 0;
    const seedCompleted = (doctorId: string, dateKey: string): Appointment => {
      n += 1;
      const appt: Appointment = {
        id: `appt-sort-test-${n}`,
        patientId: "u_patient",
        doctorId,
        clinicId: "pars-clinic",
        dateKey,
        time: "09:00",
        visitType: "in-person",
        status: "completed",
        feeToman: 350000,
        paymentStatus: "paid",
        createdAt: NOW.getTime(),
        updatedAt: NOW.getTime(),
      };
      appointmentStore.insertSeeded(appt);
      return appt;
    };
    const sara1 = seedCompleted("dr-sara-mohammadi", "2026-12-01");
    const sara2 = seedCompleted("dr-sara-mohammadi", "2026-12-02");
    const ali1 = seedCompleted("dr-ali-rezaei", "2026-12-03");
    reviewStore.add({ doctorId: "dr-sara-mohammadi", patientId: "u_patient", appointmentId: sara1.id, rating: 5 }, NOW);
    reviewStore.add({ doctorId: "dr-sara-mohammadi", patientId: "u_patient", appointmentId: sara2.id, rating: 5 }, NOW);
    reviewStore.add({ doctorId: "dr-ali-rezaei", patientId: "u_patient", appointmentId: ali1.id, rating: 3 }, NOW);

    const sorted = sortDoctors(DOCTORS, "rating", NOW).map((d) => d.id);
    expect(sorted[0]).toBe("dr-sara-mohammadi");
    expect(sorted.indexOf("dr-ali-rezaei")).toBe(1);
    // Every doctor after Ali has no reviews at all.
    expect(sorted.slice(2).length).toBe(DOCTORS.length - 2);
  });

  it("sorts by fee ascending and descending", () => {
    const asc = sortDoctors(DOCTORS, "fee-asc", NOW).map((d) => d.feeToman);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const desc = sortDoctors(DOCTORS, "fee-desc", NOW).map((d) => d.feeToman);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
  });

  it("sorts by earliest available slot", () => {
    const sorted = sortDoctors(DOCTORS, "earliest", NOW);
    const times = sorted.map((d) => getEarliestSlot(d, NOW)?.date.getTime() ?? Infinity);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("does not mutate the input array", () => {
    const input = [...DOCTORS];
    sortDoctors(input, "fee-asc", NOW);
    expect(input.map((d) => d.id)).toEqual(DOCTORS.map((d) => d.id));
  });
});

describe("availability", () => {
  it("finds an earliest slot in the future for every seeded doctor", () => {
    for (const doctor of DOCTORS) {
      const slot = getEarliestSlot(doctor, NOW);
      expect(slot, doctor.id).not.toBeNull();
      expect(slot!.date.getTime()).toBeGreaterThan(NOW.getTime());
    }
  });

  it("never returns past times on the current day", () => {
    const afternoon = slotDateTime(parseDateKey("2026-12-05") as Date, "15:00");
    for (const doctor of DOCTORS) {
      for (const slot of getAvailableSlots(doctor, afternoon)) {
        expect(slot.date.getTime()).toBeGreaterThan(afternoon.getTime());
      }
    }
  });

  it("returns slots in chronological order", () => {
    const slots = getAvailableSlots(DOCTORS[0], NOW);
    const times = slots.map((s) => s.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("is deterministic for the same doctor and now", () => {
    const a = getAvailableSlots(DOCTORS[2], NOW).map((s) => `${s.date.toISOString()}|${s.time}`);
    const b = getAvailableSlots(DOCTORS[2], NOW).map((s) => `${s.date.toISOString()}|${s.time}`);
    expect(a).toEqual(b);
  });
});

describe("URL filter parsing", () => {
  it("parses a full query into filters", () => {
    expect(
      parseFilters({ q: "sara", specialty: "cardiology", city: "tehran", insurance: "tamin", visit: "online", sort: "rating" }),
    ).toEqual({ q: "sara", specialty: "cardiology", city: "tehran", insurance: "tamin", visitType: "online", sort: "rating" });
  });

  it("falls back to defaults for invalid sort and visit values", () => {
    const parsed = parseFilters({ sort: "bogus", visit: "bogus" });
    expect(parsed.sort).toBe("earliest");
    expect(parsed.visitType).toBe("all");
  });

  it("round-trips through filtersToQuery", () => {
    const filters = withFilters({ specialty: "dermatology", visitType: "online", sort: "fee-asc" });
    const query = filtersToQuery(filters);
    expect(query).toContain("specialty=dermatology");
    expect(query).toContain("visit=online");
    expect(query).toContain("sort=fee-asc");
    expect(filtersToQuery(EMPTY_FILTERS)).toBe("");
  });
});

describe("searchDoctors", () => {
  it("applies filters and sort together", () => {
    const result = searchDoctors(withFilters({ specialty: "cardiology", sort: "fee-asc" }), NOW);
    expect(result.map((d) => d.id)).toEqual(["dr-niloofar-rahimi", "dr-sara-mohammadi"]);
  });
});
