// Owner 12-15 (F-2 approved): "There should never be a situation where the student sees eight overlapping blocks while
// the lesson player recognizes only four." For one school, class and date, the student timetable, the teacher timetable
// and school-day delivery (resolvePilotDay) return the SAME block set from the school's scheduling configuration.
// Real services over one in-memory store; no mocks of the scheduling logic.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const store = vi.hoisted(() => ({ configs: [] as Row[], slots: [] as Row[] }));
const fake = vi.hoisted(() => {
  const match = (row: Row, where: Row = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "class" || k === "Class") return true;
    if (v && typeof v === "object" && "in" in v) return (v.in as unknown[]).includes(row[k]);
    return row[k] === v;
  });
  return {
    user: { findUnique: async () => ({ id: "u1", role: "STUDENT", schoolId: "s", school: { status: "ACTIVE" },
      student: { deletedAt: null, enrollments: [{ Class: { id: "b9", schoolId: "s" } }], academicEnrollments: [] } }) },
    enrollment: { findMany: async () => [{ classId: "b9" }] },
    policyConfig: { findMany: async ({ where }: any) => store.configs.filter((r) => match(r, where)), findUnique: async () => null },
    auditLog: { findUnique: async () => null },
    timetable: { findMany: async ({ where }: any) => store.slots.filter((r) => match(r, where)).map((r) => ({ ...r, assignments: [], teacher: { id: "t", name: "T", schoolId: "s" }, class: { id: r.classId, name: r.classId } })) },
  };
});
vi.mock("@/lib/db", () => ({ prisma: fake }));

import { getTeacherTimetableDay, getTimetableForStudent } from "@/lib/timetable/timetableService";
import { resolvePilotDay } from "@/lib/curriculum/v4/pilotDay";
import { LEARNING_PREVIEW_POLICY_KEY, pilotApprovalBinding, previewPolicySchema } from "@/lib/curriculum/v4/learningPreview";
import { GRADE4_SCHOOLDAY_ACCEPTED } from "@/lib/curriculum/v4/schooldayPackage";
import { SCHOOL_ROTATION_POLICY_KEY, schoolRotationConfigSchema } from "@/lib/timetable/schoolRotation";

const ANCHOR = "2026-12-07";
const rotation = (closures: string[] = []) => ({ id: "g9", classIds: ["b9"], anchorDate: ANCHOR, pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"] as ("A" | "B")[], nonInstructionalDates: closures });
const schoolConfig = (closures: string[] = []) => schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "BLOCK_90", rotations: [rotation(closures)] });
const [selection, packageHash] = Object.entries(GRADE4_SCHOOLDAY_ACCEPTED)[0];
const REVIEWS = Object.fromEntries(["content", "rights", "access", "accessibility", "safety", "runtime", "releaseAuthorization"].map((k) => [k, "synthetic"]));
const previewPolicy = (extra: Row = {}) => previewPolicySchema.parse({ version: "learning-preview/1.0.0", status: "PILOT_ONLY", enabled: true, revokedAt: null,
  startsAt: "2026-12-06T00:00:00.000Z", endsAt: "2026-12-19T00:00:00.000Z", schoolId: "s", studentUserIds: ["u1"], classIds: ["b9"],
  canonicalRecordWrites: false, offlineDelivery: false,
  lessons: [{ selection, packageHash, revokedAt: null, approvalRecordId: "ap1", classIds: ["b9"], timetable: [{ classId: "b9", timetableId: "unbound", subject: "MATH" }], reviews: REVIEWS }], ...extra });
const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
const TIMES = [["08:00", "09:30"], ["09:45", "11:15"], ["11:45", "13:15"], ["13:30", "15:00"]];
const ENV = { V4_LEARNING_PREVIEW_ENABLED: "1" };
const at = (d: string) => new Date(d + "T10:00:00Z");

async function everyInterface(date: string) {
  const student = await getTimetableForStudent("st", at(date), "s");
  const teacher = await getTeacherTimetableDay("t", "s", at(date));
  const day = await resolvePilotDay(fake as any, { id: "u1", role: "STUDENT", schoolId: "s" } as any, at(date), at(date).getTime(), ENV);
  return {
    student: (student?.periods ?? []).map((p) => p.periodLabel).sort(),
    teacher: teacher.periods.map((p) => p.periodLabel).sort(),
    delivery: day ? day.periods.map((p) => p.periodLabel).sort() : null,
    studentStatus: student?.scheduleStatus ?? null, teacherUnavailable: teacher.unavailableClassIds,
  };
}

beforeEach(() => {
  store.slots = DAYS.flatMap((dayOfWeek) => ["A", "B"].flatMap((d) => TIMES.map(([startTime, endTime], i) =>
    ({ id: `b9:${dayOfWeek}:${d}-B${i + 1}`, schoolId: "s", classId: "b9", teacherId: "t", subject: "MATH", dayOfWeek, periodLabel: `${d}-B${i + 1}`, startTime, endTime, room: null }))));
  store.configs = [
    { id: "cfg", policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: "s", isActive: true, config: schoolConfig() },
    { id: "pp", policyKey: LEARNING_PREVIEW_POLICY_KEY, scope: "SCHOOL", schoolId: "s", isActive: true, config: previewPolicy() },
  ];
});

describe("one source: student, teacher and school-day delivery agree", () => {
  for (const [date, expected] of [["2026-12-09", "A"], ["2026-12-14", "B"], ["2026-12-17", "A"]] as const)
    it(`${date}: every interface returns exactly the four ${expected} blocks`, async () => {
      const got = await everyInterface(date);
      const four = [1, 2, 3, 4].map((i) => `${expected}-B${i}`);
      expect(got.student).toEqual(four); expect(got.teacher).toEqual(four); expect(got.delivery).toEqual(four);
    });
  it("a closure (school calendar) gives no blocks anywhere, and the next day agrees everywhere", async () => {
    store.configs[0].config = schoolConfig(["2026-12-09"]);
    const closed = await everyInterface("2026-12-09");
    expect(closed.student).toEqual([]); expect(closed.teacher).toEqual([]); expect(closed.delivery ?? []).toEqual([]);
    const next = await everyInterface("2026-12-10");
    expect(next.student).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]); expect(next.delivery).toEqual(next.student); expect(next.teacher).toEqual(next.student);
  });
  it("SCHOOL closure list (CoS P1-E): a continuous rotation is empty everywhere and does not advance", async () => {
    store.configs[0].config = schoolRotationConfigSchema.parse({ ...schoolConfig(), closures: ["2026-12-09"] });
    const closed = await everyInterface("2026-12-09");
    expect(closed.student).toEqual([]); expect(closed.teacher).toEqual([]); expect(closed.delivery ?? []).toEqual([]);
    expect(closed.studentStatus).not.toBe("CONFIGURATION_UNAVAILABLE"); expect(closed.teacherUnavailable).toEqual([]);
    const next = await everyInterface("2026-12-10");
    expect(next.student).toEqual(["A-B1", "A-B2", "A-B3", "A-B4"]); expect(next.delivery).toEqual(next.student); expect(next.teacher).toEqual(next.student);
  });
  it("SCHOOL closure on a weekday-fixed (C2) rotation: that day is empty everywhere; the other weekdays keep their type", async () => {
    const c2 = { ...rotation(), pattern: ["A", "B", "A", "B", "A", "A", "B", "A", "B", "A"] as ("A" | "B")[] };
    store.configs[0].config = schoolRotationConfigSchema.parse({ ...schoolConfig(), rotations: [c2], closures: ["2026-12-08"] });
    const closed = await everyInterface("2026-12-08");
    expect(closed.student).toEqual([]); expect(closed.teacher).toEqual([]); expect(closed.delivery ?? []).toEqual([]);
    for (const [date, d] of [["2026-12-09", "A"], ["2026-12-10", "B"], ["2026-12-15", "B"]] as const) {
      const got = await everyInterface(date), four = [1, 2, 3, 4].map((i) => `${d}-B${i}`);
      expect(got.student).toEqual(four); expect(got.teacher).toEqual(four); expect(got.delivery).toEqual(four);
    }
  });
  it("SCHOOL closure on a TRADITIONAL_45 school: 8 periods on a normal day, 0 everywhere on the holiday", async () => {
    store.slots = DAYS.flatMap((dayOfWeek) => Array.from({ length: 8 }, (_, i) => ({ id: `b9:${dayOfWeek}:P${i + 1}`, schoolId: "s", classId: "b9",
      teacherId: "t", subject: "MATH", dayOfWeek, periodLabel: `P${i + 1}`, startTime: `${String(8 + i).padStart(2, "0")}:00`, endTime: `${String(8 + i).padStart(2, "0")}:45`, room: null })));
    store.configs[0].config = schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "TRADITIONAL_45",
      rotations: [], closures: ["2026-12-09"] });
    const open = await everyInterface("2026-12-10"), eight = Array.from({ length: 8 }, (_, i) => `P${i + 1}`).sort();
    expect(open.student).toEqual(eight); expect(open.teacher).toEqual(eight); expect(open.delivery).toEqual(eight);
    const closed = await everyInterface("2026-12-09");
    expect(closed.student).toEqual([]); expect(closed.teacher).toEqual([]); expect(closed.delivery ?? []).toEqual([]);
    expect(closed.studentStatus).not.toBe("CONFIGURATION_UNAVAILABLE");
  });
  it("a SCHOOL closure before the rotation's anchor does not make the day legitimate: still unavailable", async () => {
    store.configs[0].config = schoolRotationConfigSchema.parse({ ...schoolConfig(), closures: ["2026-12-02"] });
    const got = await everyInterface("2026-12-02");
    expect(got.student).toEqual([]); expect(got.teacher).toEqual([]);
    expect(got.studentStatus).toBe("CONFIGURATION_UNAVAILABLE"); expect(got.teacherUnavailable).toEqual(["b9"]);
  });
  it("configuration unavailable: no interface shows any block (never eight); dashboards say so, delivery refuses", async () => {
    store.configs = store.configs.filter((r) => r.policyKey !== SCHOOL_ROTATION_POLICY_KEY);
    const got = await everyInterface("2026-12-09");
    expect(got.student).toEqual([]); expect(got.teacher).toEqual([]); expect(got.delivery).toBeNull();
    expect(got.studentStatus).toBe("CONFIGURATION_UNAVAILABLE"); expect(got.teacherUnavailable).toEqual(["b9"]);
  });
  it("two copies are never in force: a policy carrying its own rotations while the school has a config is refused", async () => {
    store.configs[1].config = previewPolicy({ rotations: [rotation()] });
    expect((await everyInterface("2026-12-09")).delivery).toBeNull();
  });
  it("an ambiguous school configuration (two active) refuses delivery and hides blocks on dashboards", async () => {
    store.configs.push({ ...store.configs[0], id: "cfg2" });
    const got = await everyInterface("2026-12-09");
    expect(got.delivery).toBeNull(); expect(got.student).toEqual([]); expect(got.teacher).toEqual([]);
  });
});

describe("approval binding covers the school's scheduling configuration", () => {
  it("binding with the school config differs from the legacy binding and changes with any config change", () => {
    const policy = previewPolicy();
    const legacy = pilotApprovalBinding(policy, selection, packageHash);
    const bound = pilotApprovalBinding(policy, selection, packageHash, schoolConfig());
    expect(bound).not.toBe(legacy);
    expect(pilotApprovalBinding(policy, selection, packageHash, schoolConfig(["2026-12-09"]))).not.toBe(bound);
    expect(pilotApprovalBinding(policy, selection, packageHash, { ...schoolConfig(), scheduleModel: "TRADITIONAL_45", rotations: [] })).not.toBe(bound);
  });
  it("legacy (no school config) bindings are byte-for-byte unchanged", () => {
    const policy = previewPolicy({ rotations: [rotation()] });
    expect(pilotApprovalBinding(policy, selection, packageHash)).toBe(pilotApprovalBinding(policy, selection, packageHash, null));
  });
});
