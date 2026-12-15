// A/B timetables for the two-school demo (owner C1/C2 11-18, rulings 12-15). Pure; uses the real D-7 resolver.
import { describe, expect, it } from "vitest";
import { G4_TEMPLATE, rotationBalance, rotationFor, timetableRows } from "../scripts/e2e/demo-world-timetable";
import { admittedSchooldayCatalog, resolveScheduledLessons, type AdmittedEntry } from "@/lib/curriculum/v4/admittedCatalog";
import { resolveRotationDay } from "@/lib/curriculum/v4/rotation";
import { GRADE4_SCHOOLDAY_ACCEPTED } from "@/lib/curriculum/v4/schooldayPackage";

const ANCHOR = "2026-12-07"; // a Monday
const day = (r: any, d: string) => resolveRotationDay(r, d);
const week = (r: any, monday: string) => [0, 1, 2, 3, 4].map((i) => day(r, new Date(Date.parse(monday + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10))).join("");
const labels = (rows: ReturnType<typeof timetableRows>, dow: string, d: "A" | "B") => rows.filter((r) => r.dayOfWeek === dow && r.periodLabel.startsWith(d)).map((r) => r.label);

describe("Grade 4 (owner C2, unchanged)", () => {
  const g4 = rotationFor("g4", ["c4"], 4, ANCHOR), rows = timetableRows("c4", 4);
  it("is weekday-fixed A-B-A-B-A every week", () => {
    for (const monday of ["2026-12-07", "2026-12-14", "2026-12-21", "2027-01-04"]) expect(week(g4, monday)).toBe("ABABA");
  });
  it("keeps Math Tue B4 and English Thu B4, with the approved A and B blocks", () => {
    expect(labels(rows, "MONDAY", "A")).toEqual(["Mathematics", "English", "Science", "STEM & Career Discovery"]);
    expect(labels(rows, "TUESDAY", "B")).toEqual(["Social Studies", "Computing", "Engineering", "Mathematics"]);
    expect(labels(rows, "THURSDAY", "B")).toEqual(["Social Studies", "Computing", "Engineering", "English"]);
    expect(rows).toHaveLength(20);
  });
  it("never enters closures into the rotation, so a closure cannot shift the Tue/Thu allocation", () => {
    expect(rotationFor("g4", ["c4"], 4, ANCHOR, ["2026-12-08"]).nonInstructionalDates).toEqual([]);
    expect(G4_TEMPLATE.weekdayDay).toEqual({ MONDAY: "A", TUESDAY: "B", WEDNESDAY: "A", THURSDAY: "B", FRIDAY: "A" });
  });
});

describe("Grade 9 (owner 12-15: continuous, closures explicit)", () => {
  const g9 = rotationFor("g9", ["c9"], 9, ANCHOR), rows = timetableRows("c9", 9);
  it("alternates continuously: Week 1 A-B-A-B-A, Week 2 B-A-B-A-B, never resetting on Monday", () => {
    expect(week(g9, "2026-12-07")).toBe("ABABA");
    expect(week(g9, "2026-12-14")).toBe("BABAB");
    expect(week(g9, "2026-12-21")).toBe("ABABA");
    expect(week(g9, "2026-12-28")).toBe("BABAB");
  });
  it("has both full days on every weekday (R1 allocation)", () => {
    for (const dow of ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]) {
      expect(labels(rows, dow, "A")).toEqual(["Mathematics", "Science", "English", "Social Studies"]);
      expect(labels(rows, dow, "B")).toEqual(["Civics", "Computing", "Engineering", "AgriTech Pathway"]);
    }
  });
  it("a closure does not advance the rotation: the next instructional day takes the closed day's type", () => {
    const closed = rotationFor("g9", ["c9"], 9, ANCHOR, ["2026-12-09"]); // Wed (an A day) closed
    expect(day(closed, "2026-12-09")).toBe("NONE");
    expect(week(closed, "2026-12-07")).toBe("ABNONEAB");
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
  it("closing every Monday or every Friday (a recurring closure) still cannot starve either set", () => {
    const term = Array.from({ length: 13 * 7 }, (_, i) => new Date(Date.parse(ANCHOR + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
    for (const dow of [1, 5]) {
      const closures = term.filter((d) => new Date(d + "T00:00:00Z").getUTCDay() === dow);
      const b = rotationBalance(rotationFor("g9", ["c9"], 9, ANCHOR, closures), term[0], term[term.length - 1]);
      expect(Math.abs(b.A - b.B)).toBeLessThanOrEqual(1);
    }
  });
});

describe("content resolution: timetable = subject + period, curriculum = progression, registry = admission", () => {
  const catalog = admittedSchooldayCatalog();
  const first = (grade: 4 | 9, row: { curriculumSubject: string }) => resolveScheduledLessons(catalog, { grade, subject: row.curriculumSubject })[0]?.selection ?? null;
  it("the catalog is exactly the hash-verified admission registry, with each package's declared curriculum position", () => {
    expect(catalog.map((e) => e.selection).sort()).toEqual(Object.keys(GRADE4_SCHOOLDAY_ACCEPTED).sort());
    for (const e of catalog) expect(e.packageHash).toBe(GRADE4_SCHOOLDAY_ACCEPTED[e.selection as keyof typeof GRADE4_SCHOOLDAY_ACCEPTED]);
  });
  it("today: each G4 subject block resolves to its admitted lesson; STEM & Career Discovery is an honest gap", () => {
    const rows = timetableRows("c4", 4);
    for (const label of ["Mathematics", "English", "Science", "Social Studies", "Computing", "Engineering"]) {
      const sel = first(4, rows.find((r) => r.label === label)!);
      expect(sel, label).not.toBeNull();
      expect(catalog.find((e) => e.selection === sel)).toMatchObject({ grade: 4, orderKind: "LESSON" });
    }
    expect(first(4, rows.find((r) => r.label === "STEM & Career Discovery")!)).toBeNull();
  });
  it("support and end-of-day sessions are never bound to a subject period, though they declare ENGLISH", () => {
    expect(resolveScheduledLessons(catalog, { grade: 4, subject: "ENGLISH" }).every((e) => e.orderKind === "LESSON")).toBe(true);
    expect(catalog.filter((e) => e.orderKind !== "LESSON").length).toBe(2);
  });
  it("today: every G9 block is an honest gap; no G4 (or any other grade) content is substituted", () => {
    for (const r of timetableRows("c9", 9)) expect(first(9, r), r.label).toBeNull();
  });
  it("tomorrow: an admitted G9 package resolves into G9 blocks with no timetable change, in curriculum order", () => {
    const g9 = (subject: string, unit: number, n: string): AdmittedEntry => ({ selection: `factory@x@g9-${n}`, packageHash: "f".repeat(64), grade: 9, subject,
      orderKind: "LESSON", courseId: `g9-${subject}`, unit, programOrderId: `GO-G09-${subject}-U${unit}` });
    const future = [...catalog, g9("MATH", 2, "math-u2"), g9("MATH", 1, "math-u1"), g9("AGRITECH_PATHWAY", 1, "agri-u1")];
    const rows = timetableRows("c9", 9);
    const math = rows.find((r) => r.label === "Mathematics")!, agri = rows.find((r) => r.label === "AgriTech Pathway")!;
    expect(resolveScheduledLessons(future, { grade: 9, subject: math.curriculumSubject }).map((e) => e.selection)).toEqual(["factory@x@g9-math-u1", "factory@x@g9-math-u2"]);
    expect(resolveScheduledLessons(future, { grade: 9, subject: agri.curriculumSubject })[0].selection).toBe("factory@x@g9-agri-u1");
    expect(resolveScheduledLessons(future, { grade: 4, subject: "MATH" }).every((e) => e.grade === 4)).toBe(true);
    expect(resolveScheduledLessons(future, { grade: 9, subject: "SCIENCE" })).toEqual([]);
  });
});
