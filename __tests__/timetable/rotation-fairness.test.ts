/**
 * A/B FAIRNESS over time (owner "fairness test"; CoS ruling 12-16, items 1-5). The closure/anchor/weekend cases elsewhere
 * prove the right label for ONE date; these prove BALANCE across windows and a full term, and they count what the student
 * actually receives (selectRotationSlots / scheduleForDay rows), not just resolveRotationDay.
 *
 * C2 (School B G4) balance: C2 is defined in scripts/e2e/demo-world-timetable.ts as WEEKDAY-FIXED (A = Mon/Wed/Fri,
 * B = Tue/Thu; pattern A-B-A-B-A-A-B-A-B-A) with closures NOT entered into its rotation. That is a 3:2 split by design.
 * No document states an equal-time requirement for C2, so this file asserts only what C2 defines. Whether C2 should be
 * balanced is a curriculum question for T2 (CoS routes it to 12-18).
 */
import { describe, expect, it } from "vitest";
import { resolveRotationDay, selectRotationSlots, type Rotation } from "@/lib/curriculum/v4/rotation";
import { rotationsOnDate, scheduleForDay, schoolClosureDates, schoolRotationConfigSchema, type ScheduleRead } from "@/lib/timetable/schoolRotation";
import { G4_TEMPLATE, WEEKDAYS, rotationFor, timetableRows } from "@/scripts/e2e/demo-world-timetable";

const ANCHOR = "2026-09-07"; // a Monday
const DAY = 86400000;
const at = (d: string) => Date.parse(d + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dow = (d: string) => new Date(at(d)).getUTCDay();
/** Every weekday from the anchor for `weeks` weeks. */
const weekdays = (weeks: number) => Array.from({ length: weeks * 7 }, (_, i) => iso(at(ANCHOR) + i * DAY)).filter((d) => dow(d) % 6 !== 0);
const TERM = weekdays(15);
const letters = (r: Rotation, dates: readonly string[]) => dates.map((d) => resolveRotationDay(r, d)).filter((x) => x !== "NONE");
const count = (xs: readonly string[], v: string) => xs.filter((x) => x === v).length;
let seed = 20261216;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
/** Random closures that include mid-week single days AND runs of several consecutive weekdays. */
function closureSet(): string[] {
  const out = new Set<string>();
  for (const d of TERM) if (rand() < 0.06) out.add(d);
  for (let runs = 1 + Math.floor(rand() * 3); runs > 0; runs--) {
    const start = Math.floor(rand() * (TERM.length - 6)), len = 2 + Math.floor(rand() * 4);
    for (let i = start; i < start + len; i++) out.add(TERM[i]);
  }
  return [...out].sort();
}

describe("rotation fairness: anchor sanity", () => {
  it("the anchor is a Monday and the term is 75 weekdays", () => {
    expect(dow(ANCHOR)).toBe(1);
    expect(TERM).toHaveLength(75);
  });
});

describe("1. continuous G9 (2B): balanced in every window, never reset on Monday", () => {
  const g9 = rotationFor("b-g9", ["2B"], 9, ANCHOR);
  const seq = letters(g9, TERM);
  it("every window of 10 consecutive instructional days has exactly 5 A and 5 B", () => {
    for (let i = 0; i + 10 <= seq.length; i++) {
      const w = seq.slice(i, i + 10);
      expect([count(w, "A"), count(w, "B")], `window at ${i}`).toEqual([5, 5]);
    }
  });
  it("every window of any length N has |A - B| <= 1", () => {
    for (let n = 1; n <= seq.length; n++)
      for (let i = 0; i + n <= seq.length; i++) {
        const w = seq.slice(i, i + n);
        expect(Math.abs(count(w, "A") - count(w, "B"))).toBeLessThanOrEqual(1);
      }
  });
  it("Monday continues from Friday: the sequence strictly alternates across every weekend", () => {
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    const mondays = TERM.filter((d) => dow(d) === 1).slice(1);
    for (const m of mondays) expect(resolveRotationDay(g9, m)).not.toBe(resolveRotationDay(g9, iso(at(m) - 3 * DAY)));
    // and Mondays are not all the same letter (no weekly reset)
    expect(new Set(mondays.map((m) => resolveRotationDay(g9, m))).size).toBe(2);
  });
});

describe("2. closures shift the calendar, never the A/B sequence", () => {
  const base = letters(rotationFor("b-g9", ["2B"], 9, ANCHOR), TERM);
  it("for 300 random closure sets (mid-week days and multi-day runs) the k-th instructional day keeps the k-th letter", () => {
    for (let trial = 0; trial < 300; trial++) {
      const closures = closureSet();
      const closed = rotationFor("b-g9", ["2B"], 9, ANCHOR, closures);
      for (const c of closures) expect(resolveRotationDay(closed, c)).toBe("NONE");
      const open = TERM.filter((d) => !closures.includes(d));
      const seq = letters(closed, open);
      expect(seq).toHaveLength(open.length); // no instructional day is dropped
      expect(seq).toEqual(base.slice(0, seq.length)); // no letter skipped or repeated
    }
  });
  it("a whole closed week and a mid-week closure: the sequence resumes exactly where it stopped", () => {
    const week3 = TERM.slice(10, 15), midweek = TERM[22]; // Wed of week 5
    expect(dow(midweek)).toBe(3);
    const closures = [...week3, midweek];
    const seq = letters(rotationFor("b-g9", ["2B"], 9, ANCHOR, closures), TERM.filter((d) => !closures.includes(d)));
    expect(seq).toEqual(base.slice(0, seq.length));
  });
});

describe("3. School B G4 (2A, C2): the balance C2 defines", () => {
  const g4 = rotationFor("b-g4", ["2A"], 4, ANCHOR, ["2026-09-16"]); // closures are not entered for C2
  it("C2 ignores closures: its rotation carries none", () => {
    expect(g4.nonInstructionalDates).toEqual([]);
  });
  it("the resolved day always equals C2's weekday-fixed day (Mon/Wed/Fri A, Tue/Thu B)", () => {
    for (const d of TERM) expect(resolveRotationDay(g4, d)).toBe(G4_TEMPLATE.weekdayDay[WEEKDAYS[dow(d) - 1]]);
  });
  it("every week is 3 A : 2 B, and so is every 10-day window (6 : 4), as the configured pattern defines", () => {
    const pattern = [...G4_TEMPLATE.pattern];
    expect([count(pattern, "A"), count(pattern, "B")]).toEqual([6, 4]);
    const seq = letters(g4, TERM);
    for (let w = 0; w + 5 <= seq.length; w += 5) expect(count(seq.slice(w, w + 5), "A")).toBe(3);
    for (let i = 0; i + 10 <= seq.length; i++) expect(count(seq.slice(i, i + 10), "A")).toBe(6);
  });
});

/** The weekday's timetable rows for one class, as the timetable service loads them (dayOfWeek filter). */
const rowsOn = (classId: string, grade: 4 | 9, d: string) =>
  timetableRows(classId, grade, "BLOCK_90").filter((r) => r.dayOfWeek === WEEKDAYS[dow(d) - 1]);

describe("4. each block label gets equal sessions over the balanced window (student-facing selection)", () => {
  it("G9: over 10 instructional days each of A-B1..A-B4 and B-B1..B-B4 is delivered exactly 5 times, 4 rows a day", () => {
    const g9 = rotationFor("b-g9", ["2B"], 9, ANCHOR, ["2026-09-09"]);
    const days = TERM.filter((d) => d !== "2026-09-09").slice(3, 13);
    const tally: Record<string, number> = {};
    for (const d of days) {
      const sel = selectRotationSlots([g9], ["2B"], rowsOn("2B", 9, d), d);
      expect(sel?.slots).toHaveLength(4);
      for (const s of sel!.slots) tally[s.periodLabel] = (tally[s.periodLabel] ?? 0) + 1;
    }
    expect(tally).toEqual({ "A-B1": 5, "A-B2": 5, "A-B3": 5, "A-B4": 5, "B-B1": 5, "B-B2": 5, "B-B3": 5, "B-B4": 5 });
  });
  it("G4 (C2): over 10 days A labels 6 times each and B labels 4 times each, never an empty or doubled day", () => {
    const g4 = rotationFor("b-g4", ["2A"], 4, ANCHOR);
    const tally: Record<string, number> = {};
    for (const d of TERM.slice(0, 10)) {
      const sel = selectRotationSlots([g4], ["2A"], rowsOn("2A", 4, d), d);
      expect(sel?.slots).toHaveLength(4);
      for (const s of sel!.slots) tally[s.periodLabel] = (tally[s.periodLabel] ?? 0) + 1;
    }
    expect(tally).toEqual({ "A-B1": 6, "A-B2": 6, "A-B3": 6, "A-B4": 6, "B-B1": 4, "B-B2": 4, "B-B3": 4, "B-B4": 4 });
  });
});

describe("5. a full term end to end through scheduleForDay from ONE school config (the dashboards' source)", () => {
  // School closures (config `closures`, CoS P1-E): a mid-week day, a Tue-Thu run, and a Thu-Fri run.
  const closures = ["2026-09-16", "2026-10-13", "2026-10-14", "2026-10-15", "2026-11-26", "2026-11-27"];
  const readFor = (list: readonly string[]): ScheduleRead => ({ status: "OK", config: schoolRotationConfigSchema.parse({
    version: "school-rotation/1.0.0", schoolId: "school-b", scheduleModel: "BLOCK_90",
    // Rotations carry NO closures: the school list is merged in at read time (one list governs).
    rotations: [rotationFor("b-g4", ["2A"], 4, ANCHOR), rotationFor("b-g9", ["2B"], 9, ANCHOR)],
    ...(list.length ? { closures: [...list] } : {}) }) });
  function runTerm(list: readonly string[]) {
    const read = readFor(list), per: Record<string, Record<string, number>> = { "2A": {}, "2B": {} }, g9Letters: string[] = [];
    for (const d of TERM) {
      const out = scheduleForDay(read, [...rowsOn("2A", 4, d), ...rowsOn("2B", 9, d)], new Date(at(d)));
      expect(out.unavailableClassIds, d).toEqual([]); // a closure is a legitimate empty day, never "unavailable"
      const a = out.slots.filter((s) => s.classId === "2A"), b = out.slots.filter((s) => s.classId === "2B");
      expect(a, d).toHaveLength(list.includes(d) ? 0 : 4);
      expect(b, d).toHaveLength(list.includes(d) ? 0 : 4);
      expect(new Set(b.map((s) => s.periodLabel[0])).size).toBeLessThanOrEqual(1); // never both A and B
      if (b.length) g9Letters.push(b[0].periodLabel[0]);
      for (const s of out.slots) per[s.classId][s.courseId] = (per[s.classId][s.courseId] ?? 0) + 1;
    }
    return { per, g9Letters };
  }
  it("G9 (2B): each A course runs once per A-day, each B course once per B-day, |A - B| <= 1 over the term", () => {
    const { per, g9Letters } = runTerm(closures);
    const aDays = count(g9Letters, "A"), bDays = count(g9Letters, "B");
    expect(aDays + bDays).toBe(TERM.length - closures.length);
    expect(Math.abs(aDays - bDays)).toBeLessThanOrEqual(1);
    expect(per["2B"]).toEqual({
      "stem1-g9-math": aDays, "stem1-g9-science": aDays, "stem1-g9-english": aDays, "stem1-g9-social-studies": aDays,
      "stem1-g9-civics": bDays, "stem1-g9-computing": bDays, "stem1-g9-engineering": bDays, "stem1-g9-agritech-pathway": bDays,
    });
  });
  it("G4 (2A, C2): C2's per-course counts minus the closed weekdays (hand-computed)", () => {
    // 15 weeks of C2: A (Mon/Wed/Fri) Math, English, Science, Career = 45 each; Tue B: Social, Computing, Engineering, Math;
    // Thu B: Social, Computing, Engineering, English. Closures: Wed 09-16 (A), Tue 10-13 (B-Tue), Wed 10-14 (A),
    // Thu 10-15 (B-Thu), Thu 11-26 (B-Thu), Fri 11-27 (A) = 3 A-days, 1 Tue, 2 Thu lost.
    // Math 60-3-1=56; English 60-3-2=55; Science 45-3=42; Career 45-3=42; Social/Computing/Engineering 30-1-2=27.
    expect(runTerm(closures).per["2A"]).toEqual({
      "stem1-g4-math": 56, "stem1-g4-english": 55, "stem1-g4-science": 42, "stem1-g4-stem-career-discovery": 42,
      "stem1-g4-social-studies": 27, "stem1-g4-computing": 27, "stem1-g4-engineering": 27,
    });
  });
  it("300 random school-closure sets: the G9 letter sequence through scheduleForDay is the unshifted sequence", () => {
    const base = runTerm([]).g9Letters;
    for (let trial = 0; trial < 300; trial++) {
      const list = closureSet(), { g9Letters } = runTerm(list);
      expect(g9Letters).toHaveLength(TERM.length - list.length);
      expect(g9Letters).toEqual(base.slice(0, g9Letters.length));
    }
  });
});

describe("6. the closure seam: one list, merged at read time", () => {
  const g9 = rotationFor("b-g9", ["2B"], 9, ANCHOR), g4 = rotationFor("b-g4", ["2A"], 4, ANCHOR);
  const closed = new Set(["2026-09-08", "2026-09-16"]);
  it("schoolClosureDates reads only an OK config", () => {
    const read: ScheduleRead = { status: "OK", config: schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s",
      scheduleModel: "TRADITIONAL_45", rotations: [], closures: ["2026-09-16"] }) };
    expect([...schoolClosureDates(read)]).toEqual(["2026-09-16"]);
    expect(schoolClosureDates({ status: "NONE" }).size).toBe(0);
    expect(schoolClosureDates({ status: "UNREADABLE" }).size).toBe(0);
  });
  it("a continuous rotation takes every closure; a weekday-fixed rotation only the closed day itself", () => {
    const [m9] = rotationsOnDate([g9], closed, "2026-09-17"), [m4open] = rotationsOnDate([g4], closed, "2026-09-17");
    expect(m9.nonInstructionalDates).toEqual(["2026-09-08", "2026-09-16"]);
    expect(m4open.nonInstructionalDates).toEqual([]);
    expect(resolveRotationDay(m4open, "2026-09-17")).toBe("B"); // Thursday stays B
    const [m4closed] = rotationsOnDate([g4], closed, "2026-09-16");
    expect(resolveRotationDay(m4closed, "2026-09-16")).toBe("NONE");
  });
  it("the config refuses duplicate or impossible closure dates", () => {
    const base = { version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "TRADITIONAL_45", rotations: [] };
    expect(schoolRotationConfigSchema.safeParse({ ...base, closures: ["2026-09-16", "2026-09-16"] }).success).toBe(false);
    expect(schoolRotationConfigSchema.safeParse({ ...base, closures: ["2026-02-30"] }).success).toBe(false);
    expect(schoolRotationConfigSchema.safeParse({ ...base, closures: ["16/09/2026"] }).success).toBe(false);
    expect(schoolRotationConfigSchema.safeParse({ ...base, closures: ["2026-09-16"] }).success).toBe(true);
  });
});
