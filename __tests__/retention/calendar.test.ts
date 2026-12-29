/**
 * D-RET calendar read (spec §1 "School day"): the school's timezone, the terms of its ACTIVE academic year and its
 * closures, as local dates. No active year (or no terms) yields an empty term list, which the policy turns into
 * CALENDAR_MISSING (fail closed). Term DateTimes are date-only values stored at UTC midnight, so the UTC date is used.
 * Scoped strictly by schoolId.
 */
import { describe, expect, it, vi } from "vitest";
import { loadSchoolCalendar } from "@/lib/retention/calendar";
import { itemState } from "@/lib/retention/schedulePolicy";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
function fakeDb(over: { school?: unknown; year?: unknown; closures?: unknown[] } = {}) {
  return {
    school: { findUnique: vi.fn(async () => ("school" in over ? over.school : { timezone: "Africa/Monrovia" })) },
    academicYear: { findFirst: vi.fn(async () => ("year" in over ? over.year : {
      terms: [{ startDate: d("2027-01-11"), endDate: d("2027-04-02") }, { startDate: d("2026-09-07"), endDate: d("2026-12-18") }] })) },
    schoolClosure: { findMany: vi.fn(async () => over.closures ?? [{ date: "2026-11-18" }, { date: "2026-11-19" }]) },
  };
}

describe("loadSchoolCalendar", () => {
  it("maps the active year's terms (sorted) and the closures to local dates, with the school timezone", async () => {
    const db = fakeDb();
    expect(await loadSchoolCalendar(db as never, "school-1")).toEqual({
      timezone: "Africa/Monrovia",
      terms: [{ start: "2026-09-07", end: "2026-12-18" }, { start: "2027-01-11", end: "2027-04-02" }],
      closures: ["2026-11-18", "2026-11-19"],
    });
  });
  it("queries only this school: its own timezone, its ACTIVE year, its closures", async () => {
    const db = fakeDb();
    await loadSchoolCalendar(db as never, "school-1");
    expect(db.school.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "school-1" } }));
    expect(db.academicYear.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { schoolId: "school-1", isActive: true } }));
    expect(db.schoolClosure.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { schoolId: "school-1" } }));
  });
  it("no active academic year -> no terms -> items are CALENDAR_MISSING (fail closed)", async () => {
    const cal = await loadSchoolCalendar(fakeDb({ year: null }) as never, "school-1");
    expect(cal?.terms).toEqual([]);
    expect(itemState({ minDueDate: "2026-11-18", completedAt: null, excusedAt: null }, cal!, new Date("2026-11-18T09:00:00Z"))).toBe("CALENDAR_MISSING");
  });
  it("an unknown school returns null", async () => {
    expect(await loadSchoolCalendar(fakeDb({ school: null }) as never, "nope")).toBeNull();
  });
});
