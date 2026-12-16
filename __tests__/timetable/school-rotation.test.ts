// CoS ruling F-2 (12-15): the A/B rotation is SCHOOL timetable configuration read by the normal timetable service.
// Additive: a school without it is unchanged. Uses the real D-7 selector.
import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ enrollments: [] as any[], slots: [] as any[], configs: [] as any[], configThrows: false, where: null as any, when: undefined as string | undefined }));
vi.mock("@/lib/db", () => ({ prisma: {
  enrollment: { findMany: vi.fn(async () => h.enrollments) },
  timetable: { findMany: vi.fn(async () => h.slots) },
  policyConfig: { findMany: vi.fn(async (args: any) => { h.where = args.where; if (h.configThrows) throw Error("db"); return h.configs; }) },
} }));
import { getTeacherTimetableDay, getTimetableForStudent, getTimetableForTeacher } from "@/lib/timetable/timetableService";
import { SCHOOL_ROTATION_POLICY_KEY, schoolRotationConfigSchema } from "@/lib/timetable/schoolRotation";

const ANCHOR = "2026-12-07"; // Monday; continuous G9: Mon 12-07 A, Tue B, Wed A, Thu B, Fri A, Mon 12-14 B
const slot = (classId: string, label: string, start: string, end: string) => ({ id: `${classId}:${label}`, classId, periodLabel: label, subject: "MATH",
  startTime: start, endTime: end, teacherId: "t", teacher: { id: "t", name: "T", schoolId: "s" }, class: { id: classId, name: classId }, room: null, assignments: [] });
const blockDay = (classId: string) => ["A", "B"].flatMap((d) => [["08:00", "09:30"], ["09:45", "11:15"], ["11:45", "13:15"], ["13:30", "15:00"]]
  .map(([s, e], i) => slot(classId, `${d}-B${i + 1}`, s, e)));
const traditional = (classId: string) => Array.from({ length: 8 }, (_, i) => slot(classId, `P${i + 1}`, `0${8 + Math.floor(i / 2)}:${i % 2 ? "45" : "00"}`.slice(-5), "23:59"));
const config = (closures: string[] = []) => ({ policyKey: SCHOOL_ROTATION_POLICY_KEY, config: schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "BLOCK_90",
  rotations: [{ id: "g9", classIds: ["b9"], anchorDate: ANCHOR, pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"], nonInstructionalDates: closures }] }) });
const at = (d: string) => new Date(d + "T10:00:00Z");
const labels = (r: any) => (r?.periods ?? r).map((p: any) => p.periodLabel);

beforeEach(() => { h.enrollments = [{ classId: "b9" }]; h.slots = blockDay("b9"); h.configs = [config()]; h.configThrows = false; h.where = null; h.when = undefined; });

describe("BLOCK_90 class with a school rotation config", () => {
  it("on an A day the student sees only the four A blocks", async () => {
    expect(labels(await getTimetableForStudent("st", at("2026-12-09"), "s"))).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]);
  });
  it("continuous: the next Monday (Week 2) is a B day", async () => {
    expect(labels(await getTimetableForStudent("st", at("2026-12-14"), "s"))).toEqual(["B-B1", "B-B2", "B-B3", "B-B4"]);
  });
  it("a closure is not instructional and does not advance the rotation", async () => {
    h.configs = [config(["2026-12-09"])];
    expect(await getTimetableForStudent("st", at("2026-12-09"), "s")).toBeNull(); // no instruction; not a configuration failure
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

describe("fail closed for block classes (CoS-INTERIM P1: never eight overlapping blocks)", () => {
  const traditionalCfg = { policyKey: SCHOOL_ROTATION_POLICY_KEY, config: { version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "TRADITIONAL_45", rotations: [] } };
  const cases: Array<[string, () => void]> = [
    ["no config", () => { h.configs = []; }],
    ["config read fails", () => { h.configThrows = true; }],
    ["two active configs (ambiguous)", () => { h.configs = [config(), config()]; }],
    ["malformed config", () => { h.configs = [{ policyKey: SCHOOL_ROTATION_POLICY_KEY, config: { rotations: "x" } }]; }],
    ["another school's config", () => { h.configs = [{ ...config(), config: { ...config().config, schoolId: "other" } }]; }],
    ["school declared TRADITIONAL_45 but the class has A/B blocks", () => { h.configs = [traditionalCfg]; }],
    ["rotation does not name this class", () => { h.enrollments = [{ classId: "b9x" }]; h.slots = blockDay("b9x"); }],
    ["date before the rotation anchor (selector declines)", () => { h.when = "2026-11-30"; }],
    ["BLOCK_90 rotation names the class but its rows are unlabelled (data error)", () => { h.slots = traditional("b9"); }],
  ];
  for (const [name, arrange] of cases) it(`${name}: 0 rows and a visible unavailable state, never both days`, async () => {
    arrange();
    const student = await getTimetableForStudent("st", at(h.when ?? "2026-12-09"), "s");
    expect(student?.periods ?? []).toHaveLength(0);
    expect(student?.scheduleStatus, name).toBe("CONFIGURATION_UNAVAILABLE");
    const teacher = await getTeacherTimetableDay("t", "s", at(h.when ?? "2026-12-09"));
    expect(teacher.periods).toHaveLength(0);
    expect(teacher.unavailableClassIds).toEqual([h.slots[0].classId]);
  });
});

describe("traditional (untagged) classes are unchanged in every case", () => {
  for (const arrange of [() => {}, () => { h.configs = []; }, () => { h.configThrows = true; }, () => { h.configs = [config(), config()]; }])
    it("all eight periods, status OK", async () => {
      h.enrollments = [{ classId: "a9" }]; h.slots = traditional("a9"); arrange();
      const t = await getTimetableForStudent("st", at("2026-12-09"), "s");
      expect(labels(t)).toHaveLength(8); expect(t?.scheduleStatus).toBe("OK");
    });
  it("a mixed student (traditional class OK, block class unavailable) keeps the traditional periods and is flagged", async () => {
    h.enrollments = [{ classId: "a9" }, { classId: "b9" }]; h.slots = [...traditional("a9"), ...blockDay("b9")]; h.configs = [];
    const t = await getTimetableForStudent("st", at("2026-12-09"), "s");
    expect(labels(t)).toHaveLength(8); expect(t!.periods.every((p: any) => p.classId === "a9")).toBe(true);
    expect(t?.scheduleStatus).toBe("CONFIGURATION_UNAVAILABLE");
  });
  it("the schema refuses a rotation not anchored on a Monday, and rotations on a TRADITIONAL_45 school", () => {
    expect(() => schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "BLOCK_90", rotations: [{ id: "x", classIds: ["c"], anchorDate: "2026-12-08", pattern: ["A"], nonInstructionalDates: [] }] })).toThrow();
    expect(() => schoolRotationConfigSchema.parse({ ...config().config, scheduleModel: "TRADITIONAL_45" })).toThrow();
  });
});
