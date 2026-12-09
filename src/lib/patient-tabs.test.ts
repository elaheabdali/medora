import { describe, expect, it } from "vitest";
import { parseDateKey, slotDateTime } from "./dates";
import { upcomingAppointments, VISIT_APPOINTMENT_ID } from "./patient";
import { filterAppointments, filterNotifications, resolveAppointmentFilter, resolveNotificationFilter, resolvePatientTab } from "./patient-tabs";

describe("resolvePatientTab", () => {
  it("honours an explicit valid ?tab=", () => {
    expect(resolvePatientTab("notifications", null)).toBe("notifications");
    expect(resolvePatientTab("waitlist", "success")).toBe("waitlist");
  });

  it("opens the appointments tab on a payment return, so its banner stays visible", () => {
    expect(resolvePatientTab(null, "success")).toBe("appointments");
    expect(resolvePatientTab(null, "failed")).toBe("appointments");
  });

  it("falls back to the dashboard for unknown or missing tabs", () => {
    expect(resolvePatientTab(null, null)).toBe("dashboard");
    expect(resolvePatientTab("nope", null)).toBe("dashboard");
    expect(resolvePatientTab("", null)).toBe("dashboard");
  });
});

describe("resolveAppointmentFilter / resolveNotificationFilter", () => {
  it("honours a valid ?filter= and falls back for anything else", () => {
    // The filter is URL state (?filter=…) so a reload restores it.
    expect(resolveAppointmentFilter("past")).toBe("past");
    expect(resolveAppointmentFilter("upcoming")).toBe("upcoming");
    expect(resolveAppointmentFilter(null)).toBe("upcoming");
    expect(resolveAppointmentFilter("nope")).toBe("upcoming");
    // A value from the other tab's domain is not valid here — the
    // notifications tab's "unread" must not switch the appointments
    // view, it just falls back to the default.
    expect(resolveAppointmentFilter("unread")).toBe("upcoming");
    expect(resolveNotificationFilter("unread")).toBe("unread");
    expect(resolveNotificationFilter("read")).toBe("read");
    expect(resolveNotificationFilter("all")).toBe("all");
    expect(resolveNotificationFilter(null)).toBe("all");
    expect(resolveNotificationFilter("past")).toBe("all");
  });
});

describe("filterAppointments (Upcoming / Past)", () => {
  // Same Tehran-anchored fixture style as patient.test.ts: slot
  // times are Tehran wall time, so the instant comes from
  // slotDateTime() and the tests mean the same in any runner
  // timezone.
  const DAY = "2026-12-09";
  const at = (time: string): Date => slotDateTime(parseDateKey(DAY) as Date, time);
  const view = (time: string, status = "booked") => ({
    id: `appt-${time}`,
    date: DAY,
    time,
    status: status as "booked" | "checked_in" | "cancelled" | "completed",
  });

  it("splits upcoming from past", () => {
    const list = [view("09:00"), view("11:00", "cancelled"), view("12:00", "completed"), view("13:00")];
    expect(filterAppointments(list, "upcoming", at("08:00")).map((a) => a.time)).toEqual(["09:00", "13:00"]);
    expect(filterAppointments(list, "past", at("08:00")).map((a) => a.time)).toEqual(["11:00", "12:00"]);
  });

  it("a booked visit becomes past once its slot passes", () => {
    const list = [view("09:00"), view("17:30")];
    expect(filterAppointments(list, "upcoming", at("15:58")).map((a) => a.time)).toEqual(["17:30"]);
    expect(filterAppointments(list, "past", at("15:58")).map((a) => a.time)).toEqual(["09:00"]);
  });

  it("the Upcoming count agrees with the dashboard count when the seed visit is present", () => {
    // Live Dec 9 case: the dashboard said 2 upcoming while the tab
    // counted 3 — the extra one was the demo visit seed, which the
    // dashboard excludes but the tab filter counted.
    const list = [view("09:00"), view("13:00"), { ...view("16:07"), id: VISIT_APPOINTMENT_ID }];
    expect(filterAppointments(list, "upcoming", at("08:00")).map((a) => a.time)).toEqual([
      "09:00",
      "13:00",
    ]);
    expect(filterAppointments(list, "upcoming", at("08:00"))).toHaveLength(
      upcomingAppointments(list, at("08:00")).length,
    );
  });
});

describe("filterNotifications (All / Unread / Read)", () => {
  const feed = [
    { id: "n1", read: false },
    { id: "n2", read: true },
    { id: "n3", read: false },
  ];

  it("returns everything for 'all'", () => {
    expect(filterNotifications(feed, "all").map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
  });

  it("splits unread from read", () => {
    expect(filterNotifications(feed, "unread").map((n) => n.id)).toEqual(["n1", "n3"]);
    expect(filterNotifications(feed, "read").map((n) => n.id)).toEqual(["n2"]);
  });

  it("returns an empty list when a filter matches nothing", () => {
    expect(filterNotifications([], "unread")).toEqual([]);
    expect(filterNotifications(feed.filter((n) => n.read), "unread")).toEqual([]);
  });
});
