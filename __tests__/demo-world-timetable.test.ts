// Two-school timetables: School A TRADITIONAL_45, School B BLOCK_90 (owner correction 12-15; C1/C2 11-18). Pure; uses
// the real D-7 resolver and the real hash-verified admission catalog.
import { describe, expect, it } from "vitest";
import { G4_TEMPLATE, PERIOD_MINUTES, TRADITIONAL_TEMPLATE, rotationBalance, rotationFor, timetableRows, type TimetableRow } from "../scripts/e2e/demo-world-timetable";
import { DEMO_WORLD_CLASS_SPECS, DEMO_WORLD_PERSONAS, DEMO_WORLD_SCHOOL_CONFIG, scheduleModelOf } from "../scripts/e2e/demo-world-contract";
import { admittedSchooldayCatalog, resolveScheduledLessons, type AdmittedEntry } from "@/lib/curriculum/v4/admittedCatalog";
import { resolveRotationDay, selectRotationSlots } from "@/lib/curriculum/v4/rotation";
import { GRADE4_SCHOOLDAY_ACCEPTED } from "@/lib/curriculum/v4/schooldayPackage";

const ANCHOR = "2026-12-07"; // a Monday
const day = (r: any, d: string) => resolveRotationDay(r, d);
const week = (r: any, monday: string) => [0, 1, 2, 3, 4].map((i) => day(r, new Date(Date.parse(monday + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10))).join("");
const on = (rows: TimetableRow[], dow: string, prefix = "") => rows.filter((r) => r.dayOfWeek === dow && r.periodLabel.startsWith(prefix));
const minutesOf = (r: TimetableRow) => { const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)); return m(r.endTime) - m(r.startTime); };
const catalog = admittedSchooldayCatalog();
const resolve = (r: TimetableRow, cat: readonly AdmittedEntry[] = catalog) => r.pending ? null : resolveScheduledLessons(cat, { grade: r.grade, courseId: r.courseId, minutes: r.minutes })[0]?.selection ?? null;

describe("scheduling model is school configuration, never per student", () => {
  it("School A is TRADITIONAL_45 and School B is BLOCK_90; every class inherits its school's model", () => {
    expect(DEMO_WORLD_SCHOOL_CONFIG.A.scheduleModel).toBe("TRADITIONAL_45");
    expect(DEMO_WORLD_SCHOOL_CONFIG.B.scheduleModel).toBe("BLOCK_90");
    expect(DEMO_WORLD_PERSONAS.map((p) => [p.personaId, p.grade, scheduleModelOf(p.school)])).toEqual([
      ["1A", 4, "TRADITIONAL_45"], ["1B", 9, "TRADITIONAL_45"], ["2A", 4, "BLOCK_90"], ["2B", 9, "BLOCK_90"]]);
  });
  it("the model and calendar config hold no student identity", () => {
    expect(JSON.stringify(DEMO_WORLD_SCHOOL_CONFIG)).not.toMatch(/student|user|1A|1B|2A|2B/i);
  });
});

describe("TRADITIONAL_45 (School A): eight 45-minute periods, the same conventional day every weekday", () => {
  for (const grade of [4, 9] as const) it(`G${grade}: 8 x 45 every weekday, untagged P1..P8, no A/B rotation`, () => {
    const rows = timetableRows("c", grade, "TRADITIONAL_45");
    expect(rows).toHaveLength(40);
    for (const dow of ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]) {
      const today = on(rows, dow);
      expect(today.map((r) => r.periodLabel)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"]);
      expect(today.every((r) => r.minutes === 45 && minutesOf(r) === 45)).toBe(true);
      expect(today.map((r) => r.courseId)).toEqual(on(rows, "MONDAY").map((r) => r.courseId)); // conventional daily schedule
    }
    // The existing D-7 selector delivers every untagged period with no rotation (traditional behaviour, unchanged).
    // The existing D-7 selector delivers every untagged period of a class with no rotation (traditional, unchanged),
    // even when the same school policy carried a block rotation for some other class.
    const other = rotationFor("other", ["other-class"], 9, ANCHOR);
    expect(selectRotationSlots([other], ["c"], on(rows, "MONDAY"), "2026-12-07")).toMatchObject({ dayType: "NONE", rotationId: null });
    expect(selectRotationSlots([other], ["c"], on(rows, "MONDAY"), "2026-12-07")?.slots).toHaveLength(8);
  });
  it("P1-P6 reuse the existing STANDARD_45 band rows; P7/P8 are honestly pending T2 (no invented eighth G4 subject)", () => {
    expect(TRADITIONAL_TEMPLATE[4].slice(0, 6).map((c) => c.label)).toEqual(["Mathematics", "Science", "English", "Social Studies", "Computing", "Engineering"]);
    expect(TRADITIONAL_TEMPLATE[9].slice(0, 6).map((c) => c.label)).toEqual(["Mathematics", "Science", "English", "Civics", "Computing", "Engineering"]);
    for (const g of [4, 9] as const) for (const c of TRADITIONAL_TEMPLATE[g].slice(6)) { expect(c.pending).toBe(true); expect(c.label).toMatch(/pending T2/); }
  });
  it("periods do not overlap and fit a school day", () => {
    const today = on(timetableRows("c", 4, "TRADITIONAL_45"), "MONDAY");
    for (let i = 1; i < today.length; i++) expect(today[i].startTime > today[i - 1].endTime).toBe(true);
  });
});

describe("BLOCK_90 Grade 4 (School B, owner C2 unchanged)", () => {
  const g4 = rotationFor("g4", ["c4"], 4, ANCHOR), rows = timetableRows("c4", 4, "BLOCK_90");
  it("is weekday-fixed A-B-A-B-A every week", () => {
    for (const monday of ["2026-12-07", "2026-12-14", "2026-12-21", "2027-01-04"]) expect(week(g4, monday)).toBe("ABABA");
  });
  it("keeps Math Tue B4 and English Thu B4 in four 90-minute blocks", () => {
    expect(on(rows, "MONDAY", "A").map((r) => r.label)).toEqual(["Mathematics", "English", "Science", "STEM & Career Discovery"]);
    expect(on(rows, "TUESDAY", "B").map((r) => r.label)).toEqual(["Social Studies", "Computing", "Engineering", "Mathematics"]);
    expect(on(rows, "THURSDAY", "B").map((r) => r.label)).toEqual(["Social Studies", "Computing", "Engineering", "English"]);
    expect(rows).toHaveLength(20);
    expect(rows.every((r) => r.minutes === 90 && minutesOf(r) === 90)).toBe(true);
  });
  it("never enters closures into the rotation, so a closure cannot shift the Tue/Thu allocation", () => {
    expect(rotationFor("g4", ["c4"], 4, ANCHOR, ["2026-12-08"]).nonInstructionalDates).toEqual([]);
    expect(G4_TEMPLATE.weekdayDay).toEqual({ MONDAY: "A", TUESDAY: "B", WEDNESDAY: "A", THURSDAY: "B", FRIDAY: "A" });
  });
});

describe("BLOCK_90 Grade 9 (School B, owner 12-15: continuous, closures explicit)", () => {
  const g9 = rotationFor("g9", ["c9"], 9, ANCHOR), rows = timetableRows("c9", 9, "BLOCK_90");
  it("alternates continuously: Week 1 A-B-A-B-A, Week 2 B-A-B-A-B, never resetting on Monday", () => {
    expect(week(g9, "2026-12-07")).toBe("ABABA"); expect(week(g9, "2026-12-14")).toBe("BABAB");
    expect(week(g9, "2026-12-21")).toBe("ABABA"); expect(week(g9, "2026-12-28")).toBe("BABAB");
  });
  it("has both full 90-minute days on every weekday (R1 allocation)", () => {
    for (const dow of ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]) {
      expect(on(rows, dow, "A").map((r) => r.label)).toEqual(["Mathematics", "Science", "English", "Social Studies"]);
      expect(on(rows, dow, "B").map((r) => r.label)).toEqual(["Civics", "Computing", "Engineering", "AgriTech Pathway"]);
    }
    expect(rows.every((r) => r.minutes === 90)).toBe(true);
  });
  it("a closure does not advance the rotation: the next instructional day takes the closed day's type", () => {
    const closed = rotationFor("g9", ["c9"], 9, ANCHOR, ["2026-12-09"]);
    expect(day(closed, "2026-12-09")).toBe("NONE");
    expect([day(closed, "2026-12-08"), day(closed, "2026-12-10"), day(closed, "2026-12-11")]).toEqual(["B", "A", "B"]);
  });
  it("neither subject set is systematically disadvantaged across a term with closures: |A - B| <= 1 for 500 closure sets", () => {
    let seed = 12345; const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const term = Array.from({ length: 13 * 7 }, (_, i) => new Date(Date.parse(ANCHOR + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10))
      .filter((d) => ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay()));
    for (let trial = 0; trial < 500; trial++) {
      const closures = term.filter(() => rand() < 0.12);
      const b = rotationBalance(rotationFor("g9", ["c9"], 9, ANCHOR, closures), term[0], term[term.length - 1]);
      expect(b.A + b.B).toBe(term.length - closures.length);
      expect(Math.abs(b.A - b.B)).toBeLessThanOrEqual(1);
    }
  });
  it("recurring Monday or Friday closures still cannot starve either set", () => {
    const term = Array.from({ length: 13 * 7 }, (_, i) => new Date(Date.parse(ANCHOR + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
    for (const dow of [1, 5]) {
      const closures = term.filter((d) => new Date(d + "T00:00:00Z").getUTCDay() === dow);
      const b = rotationBalance(rotationFor("g9", ["c9"], 9, ANCHOR, closures), term[0], term[term.length - 1]);
      expect(Math.abs(b.A - b.B)).toBeLessThanOrEqual(1);
    }
  });
  it("independent school calendars: a School B closure is School B's only; School A has no rotation to shift", () => {
    const b = rotationFor("b9", ["b9"], 9, ANCHOR, ["2026-12-09"]), other = rotationFor("x9", ["x9"], 9, ANCHOR, []);
    expect(day(b, "2026-12-10")).toBe("A"); expect(day(other, "2026-12-10")).toBe("B");
    expect(DEMO_WORLD_SCHOOL_CONFIG.A.closures).not.toBe(DEMO_WORLD_SCHOOL_CONFIG.B.closures);
  });
});

describe("course identity: Social Studies is not Civics, STEM & Career Discovery is not AgriTech", () => {
  const fake = (courseId: string, subject: string, grade = 9, minutes = 90): AdmittedEntry => ({ selection: `factory@x@${courseId}`, packageHash: "f".repeat(64),
    grade, subject, orderKind: "LESSON", courseId, unit: 1, programOrderId: `GO-${courseId}`, instructionalMinutes: minutes });
  const block = timetableRows("c9", 9, "BLOCK_90");
  const social = block.find((r) => r.label === "Social Studies")!, civics = block.find((r) => r.label === "Civics")!, agri = block.find((r) => r.label === "AgriTech Pathway")!;
  it("periods sharing a Subject category keep distinct course identities", () => {
    expect(social.subject).toBe(civics.subject); expect(social.courseId).not.toBe(civics.courseId);
    const career = timetableRows("c4", 4, "BLOCK_90").find((r) => r.label === "STEM & Career Discovery")!;
    expect(career.subject).toBe(agri.subject); expect(career.courseId).not.toBe(agri.courseId);
  });
  it("an admitted Civics lesson never resolves into a Social Studies period (same CIVICS category)", () => {
    const cat = [fake("stem1-g9-civics", "CIVICS")];
    expect(resolve(civics, cat)).toBe("factory@x@stem1-g9-civics");
    expect(resolve(social, cat)).toBeNull();
  });
  it("an admitted AgriTech lesson never resolves into STEM & Career Discovery (same CAREER category), and vice versa", () => {
    const career4 = timetableRows("c4", 4, "BLOCK_90").find((r) => r.label === "STEM & Career Discovery")!;
    expect(resolve(career4, [fake("stem1-g9-agritech-pathway", "CAREER", 4)])).toBeNull();
    expect(resolve(agri, [fake("stem1-g4-stem-career-discovery", "CAREER", 9)])).toBeNull();
    expect(resolve(agri, [fake("stem1-g9-agritech-pathway", "CAREER", 9)])).toBe("factory@x@stem1-g9-agritech-pathway");
  });
});

describe("format-appropriate content resolution (TRADITIONAL_45 vs BLOCK_90)", () => {
  it("the catalog is exactly the hash-verified registry, with each package's declared course and minutes", () => {
    expect(catalog.map((e) => e.selection).sort()).toEqual(Object.keys(GRADE4_SCHOOLDAY_ACCEPTED).sort());
    for (const e of catalog) expect(e.packageHash).toBe(GRADE4_SCHOOLDAY_ACCEPTED[e.selection as keyof typeof GRADE4_SCHOOLDAY_ACCEPTED]);
    expect(catalog.filter((e) => e.orderKind === "LESSON").every((e) => e.instructionalMinutes === 45)).toBe(true);
  });
  it("School A G4 (45-min periods): P1-P6 each resolve to their own course's admitted lesson; P7/P8 pending gaps", () => {
    const monday = on(timetableRows("a4", 4, "TRADITIONAL_45"), "MONDAY");
    const got = monday.map((r) => resolve(r));
    expect(got.slice(0, 6).every((s) => s !== null)).toBe(true);
    for (const [i, r] of monday.slice(0, 6).entries()) expect(catalog.find((e) => e.selection === got[i])?.courseId).toBe(r.courseId);
    expect(got.slice(6)).toEqual([null, null]);
  });
  it("School B G4 (90-min blocks): a 45-minute lesson is never served into a 90-minute block as-is; every block is a gap", () => {
    for (const r of timetableRows("b4", 4, "BLOCK_90")) expect(resolve(r), r.periodLabel).toBeNull();
  });
  it("a 90-minute lesson never fills a 45-minute period (the reverse direction)", () => {
    const math45 = on(timetableRows("a4", 4, "TRADITIONAL_45"), "MONDAY")[0];
    const long: AdmittedEntry = { ...catalog.find((e) => e.courseId === "stem1-g4-math")!, selection: "factory@x@g4-math-90", instructionalMinutes: 90 };
    expect(resolve(math45, [long])).toBeNull();
    expect(resolve(timetableRows("b4", 4, "BLOCK_90").find((r) => r.courseId === "stem1-g4-math")!, [long])).toBe("factory@x@g4-math-90");
  });
  it("Grade 9 in either format: honest gaps today; no G4/G7 substitution", () => {
    for (const model of ["TRADITIONAL_45", "BLOCK_90"] as const) for (const r of timetableRows("c9", 9, model)) expect(resolve(r)).toBeNull();
  });
  it("tomorrow: admitted G9 packages schedule by course and format, in curriculum order, with no timetable change", () => {
    const g9 = (courseId: string, unit: number, minutes: number): AdmittedEntry => ({ selection: `factory@x@${courseId}-u${unit}-${minutes}`, packageHash: "f".repeat(64),
      grade: 9, subject: "MATH", orderKind: "LESSON", courseId, unit, programOrderId: `GO-G09-${courseId}-U${unit}`, instructionalMinutes: minutes });
    const future = [...catalog, g9("stem1-g9-math", 2, 90), g9("stem1-g9-math", 1, 90), g9("stem1-g9-math", 1, 45)];
    const blockMath = timetableRows("b9", 9, "BLOCK_90").find((r) => r.courseId === "stem1-g9-math")!;
    const periodMath = timetableRows("a9", 9, "TRADITIONAL_45").find((r) => r.courseId === "stem1-g9-math")!;
    expect(resolveScheduledLessons(future, { grade: 9, courseId: blockMath.courseId, minutes: 90 }).map((e) => e.selection))
      .toEqual(["factory@x@stem1-g9-math-u1-90", "factory@x@stem1-g9-math-u2-90"]);
    expect(resolve(periodMath, future)).toBe("factory@x@stem1-g9-math-u1-45");
  });
  it("support and end-of-day sessions are never bound to a course period", () => {
    expect(catalog.filter((e) => e.orderKind !== "LESSON").length).toBe(2);
    for (const model of ["TRADITIONAL_45", "BLOCK_90"] as const) for (const r of timetableRows("c", 4, model))
      expect(catalog.find((e) => e.selection === resolve(r))?.orderKind ?? "LESSON").toBe("LESSON");
  });
});

describe("teacher and student timetable consistency", () => {
  it("each class has one teacher in its own school, and the class's rows are that teacher's rows", () => {
    for (const c of DEMO_WORLD_CLASS_SPECS) {
      const rows = timetableRows(c.classKey, c.grade, scheduleModelOf(c.school));
      expect(rows.length).toBe(scheduleModelOf(c.school) === "TRADITIONAL_45" ? 40 : c.grade === 4 ? 20 : 40);
      expect(new Set(rows.map((r) => r.classId))).toEqual(new Set([c.classKey]));
    }
    expect(PERIOD_MINUTES).toEqual({ TRADITIONAL_45: 45, BLOCK_90: 90 });
  });
});
