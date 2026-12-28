/**
 * D-RET pure core (spec T1-D-RET-SPEC-20261113, CoS-approved): policy liberialearn-retention-schedule/1.0.0. A timed
 * task is due on the first SCHOOL day on or after completion + 7 CALENDAR days (school timezone); MISSED after G = 3
 * school days of grace; a date no term covers is CALENDAR_MISSING (never silently due). Retention credit only while DUE.
 */
import { describe, expect, it } from "vitest";
import { MIN_DELAY_DAYS, MISSED_GRACE_SCHOOL_DAYS, RETENTION_SCHEDULE_POLICY_ID, canEarnRetention, isSchoolDay, itemState, localDate, minDueDate,
  nextSchoolDay, type SchoolCalendar } from "@/lib/retention/schedulePolicy";

const cal = (over: Partial<SchoolCalendar> = {}): SchoolCalendar => ({ timezone: "Africa/Monrovia",
  terms: [{ start: "2026-09-07", end: "2026-12-18" }, { start: "2027-01-11", end: "2027-04-02" }], closures: [], ...over });
const at = (iso: string) => new Date(iso);

describe("policy constants", () => {
  it("names the founder-approved policy, the 7-day minimum and the CoS grace of 3 school days", () => {
    expect(RETENTION_SCHEDULE_POLICY_ID).toBe("liberialearn-retention-schedule/1.0.0");
    expect(MIN_DELAY_DAYS).toBe(7);
    expect(MISSED_GRACE_SCHOOL_DAYS).toBe(3);
  });
});

describe("school days", () => {
  it("weekdays inside a term are school days; weekends, closures and dates outside every term are not", () => {
    expect(isSchoolDay(cal(), "2026-11-18")).toBe(true); // Wednesday
    expect(isSchoolDay(cal(), "2026-11-21")).toBe(false); // Saturday
    expect(isSchoolDay(cal({ closures: ["2026-11-18"] }), "2026-11-18")).toBe(false);
    expect(isSchoolDay(cal(), "2026-12-28")).toBe(false); // between terms
  });
  it("the local date follows the school timezone (a 23:30 UTC completion is the next day in Lagos)", () => {
    expect(localDate(at("2026-11-11T23:30:00Z"), "Africa/Monrovia")).toBe("2026-11-11");
    expect(localDate(at("2026-11-11T23:30:00Z"), "Africa/Lagos")).toBe("2026-11-12");
  });
});

describe("due date: first school day on or after completion + 7 calendar days", () => {
  it("completed Wednesday -> due next Wednesday when it is a school day", () => {
    const min = minDueDate(at("2026-11-11T10:00:00Z"), 7, "Africa/Monrovia");
    expect(min).toBe("2026-11-18");
    expect(nextSchoolDay(cal(), min)).toBe("2026-11-18");
  });
  it("a closure on day 7 moves it to the next school day", () => {
    expect(nextSchoolDay(cal({ closures: ["2026-11-18"] }), "2026-11-18")).toBe("2026-11-19");
  });
  it("day 7 on a Saturday moves it to Monday; a term break moves it to the next term's first school day", () => {
    expect(nextSchoolDay(cal(), minDueDate(at("2026-11-14T10:00:00Z"), 7, "Africa/Monrovia"))).toBe("2026-11-23");
    expect(nextSchoolDay(cal(), "2026-12-21")).toBe("2027-01-11");
  });
  it("a date no term covers, with no later term, is CALENDAR_MISSING (null), never silently due", () => {
    expect(nextSchoolDay(cal({ terms: [{ start: "2026-09-07", end: "2026-11-13" }] }), "2026-11-18")).toBeNull();
    expect(nextSchoolDay(cal({ terms: [] }), "2026-11-18")).toBeNull();
  });
  it("a delay below the policy minimum is refused", () => {
    expect(() => minDueDate(at("2026-11-11T10:00:00Z"), 6, "Africa/Monrovia")).toThrow("retention_delay_below_policy_minimum");
  });
});

describe("item state on the server clock", () => {
  const item = { minDueDate: "2026-11-18", completedAt: null, excusedAt: null };
  it("SCHEDULED before the due day, DUE on it and through 3 school days of grace, MISSED after", () => {
    expect(itemState(item, cal(), at("2026-11-17T12:00:00Z"))).toBe("SCHEDULED"); // day 6
    expect(itemState(item, cal(), at("2026-11-18T08:00:00Z"))).toBe("DUE");
    expect(itemState(item, cal(), at("2026-11-23T08:00:00Z"))).toBe("DUE"); // Thu 19, Fri 20, Mon 23 = 3 school days of grace
    expect(itemState(item, cal(), at("2026-11-24T08:00:00Z"))).toBe("MISSED");
  });
  it("DONE and EXCUSED are terminal; CALENDAR_MISSING when no school day can be found", () => {
    expect(itemState({ ...item, completedAt: "2026-11-18T09:00:00Z" }, cal(), at("2026-12-01T00:00:00Z"))).toBe("DONE");
    expect(itemState({ ...item, excusedAt: "2026-11-19T09:00:00Z" }, cal(), at("2026-12-01T00:00:00Z"))).toBe("EXCUSED");
    expect(itemState(item, cal({ terms: [] }), at("2026-11-18T08:00:00Z"))).toBe("CALENDAR_MISSING");
  });
  it("retention credit only while DUE", () => {
    expect(canEarnRetention("DUE")).toBe(true);
    for (const s of ["SCHEDULED", "MISSED", "DONE", "EXCUSED", "CALENDAR_MISSING"] as const) expect(canEarnRetention(s), s).toBe(false);
  });
});
