// CoS ruling F-2 (12-15): the A/B rotation is SCHOOL timetable configuration read by the normal timetable service.
// Additive: a school without it is unchanged. Uses the real D-7 selector.
import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ enrollments: [] as any[], slots: [] as any[], configs: [] as any[], configThrows: false, where: null as any }));
vi.mock("@/lib/db", () => ({ prisma: {
  enrollment: { findMany: vi.fn(async () => h.enrollments) },
  timetable: { findMany: vi.fn(async () => h.slots) },
  policyConfig: { findMany: vi.fn(async (args: any) => { h.where = args.where; if (h.configThrows) throw Error("db"); return h.configs; }) },
} }));
import { getTimetableForStudent, getTimetableForTeacher } from "@/lib/timetable/timetableService";
import { SCHOOL_ROTATION_POLICY_KEY, schoolRotationConfigSchema } from "@/lib/timetable/schoolRotation";

const ANCHOR = "2026-12-07"; // Monday; continuous G9: Mon 12-07 A, Tue B, Wed A, Thu B, Fri A, Mon 12-14 B
const slot = (classId: string, label: string, start: string, end: string) => ({ id: `${classId}:${label}`, classId, periodLabel: label, subject: "MATH",
  startTime: start, endTime: end, teacherId: "t", teacher: { id: "t", name: "T", schoolId: "s" }, class: { id: classId, name: classId }, room: null, assignments: [] });
const blockDay = (classId: string) => ["A", "B"].flatMap((d) => [["08:00", "09:30"], ["09:45", "11:15"], ["11:45", "13:15"], ["13:30", "15:00"]]
  .map(([s, e], i) => slot(classId, `${d}-B${i + 1}`, s, e)));
const traditional = (classId: string) => Array.from({ length: 8 }, (_, i) => slot(classId, `P${i + 1}`, `0${8 + Math.floor(i / 2)}:${i % 2 ? "45" : "00"}`.slice(-5), "23:59"));
const config = (closures: string[] = []) => ({ config: schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s",
  rotations: [{ id: "g9", classIds: ["b9"], anchorDate: ANCHOR, pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"], nonInstructionalDates: closures }] }) });
const at = (d: string) => new Date(d + "T10:00:00Z");
const labels = (r: any) => (r?.periods ?? r).map((p: any) => p.periodLabel);

beforeEach(() => { h.enrollments = [{ classId: "b9" }]; h.slots = blockDay("b9"); h.configs = [config()]; h.configThrows = false; h.where = null; });

describe("BLOCK_90 class with a school rotation config", () => {
  it("on an A day the student sees only the four A blocks", async () => {
    expect(labels(await getTimetableForStudent("st", at("2026-12-09"), "s"))).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]);
  });
  it("continuous: the next Monday (Week 2) is a B day", async () => {
    expect(labels(await getTimetableForStudent("st", at("2026-12-14"), "s"))).toEqual(["B-B1", "B-B2", "B-B3", "B-B4"]);
  });
  it("a closure is not instructional and does not advance the rotation", async () => {
    h.configs = [config(["2026-12-09"])];
    expect(await getTimetableForStudent("st", at("2026-12-09"), "s")).toBeNull();
    expect(labels(await getTimetableForStudent("st", at("2026-12-10"), "s"))).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]);
  });
  it("the teacher sees exactly the same blocks for that class", async () => {
    expect(labels(await getTimetableForTeacher("t", "s", at("2026-12-09")))).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]);
  });
  it("reads only this school's active rotation config (tenant scoped)", async () => {
    await getTimetableForStudent("st", at("2026-12-09"), "s");
    expect(h.where).toMatchObject({ policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: "s", isActive: true });
  });
});

describe("unchanged without (valid) config", () => {
  it("TRADITIONAL_45 class: all eight periods, config or not", async () => {
    h.enrollments = [{ classId: "a9" }]; h.slots = traditional("a9");
    expect(labels(await getTimetableForStudent("st", at("2026-12-09"), "s"))).toHaveLength(8);
    h.configs = [];
    expect(labels(await getTimetableForStudent("st", at("2026-12-09"), "s"))).toHaveLength(8);
  });
  it.each([["no config", () => { h.configs = []; }], ["config read fails", () => { h.configThrows = true; }],
    ["two active configs (ambiguous)", () => { h.configs = [config(), config()]; }], ["malformed config", () => { h.configs = [{ config: { rotations: "x" } }]; }]])(
    "%s: the class's rows are returned as before", async (_n, arrange) => {
      arrange();
      expect(labels(await getTimetableForStudent("st", at("2026-12-09"), "s"))).toHaveLength(8);
    });
  it("the schema refuses a rotation that is not anchored on a Monday or has the wrong pattern length", () => {
    expect(() => schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s", rotations: [{ id: "x", classIds: ["c"], anchorDate: "2026-12-08", pattern: ["A"], nonInstructionalDates: [] }] })).toThrow();
  });
});
