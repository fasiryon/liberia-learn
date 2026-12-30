import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => { const table = () => ({ findMany: vi.fn(), findFirst: vi.fn() }); return { studentGuardian: table(), homework: table(), homeworkSubmission: table(), assignment: table(), attendance: table(), studentProgress: table(), enrollment: table(), studentMasteryProfile: table(), guardianMessage: table() }; });
const page = vi.hoisted(() => ({ user: null as any, cookie: undefined as string | undefined, targets: new Map<string, string[]>() }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getOptionalUser: async () => page.user }));
vi.mock("@/lib/serverFlags", () => ({ isGuardianPortalEnabled: () => true }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => (page.cookie ? { value: page.cookie } : undefined) }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/assignments/targeting", () => ({ listAssignmentTargeting: async () => page.targets, isAssignmentVisibleToStudent: (id: string, student: string) => page.targets.get(id)?.includes(student) ?? true }));

import { attendanceDays, longestAway } from "@/lib/guardian/childAttendance";
import { awayWithoutWord, childHome, childSchoolwork, childSubjects, childTeachers } from "@/lib/guardian/childSchool";
import { parentVisitor } from "@/lib/guardian/parentVisitor";

const now = new Date("2026-12-07T15:00:00Z");
const child = { id: "s1", userId: "u1", schoolId: "school", name: "Finda Pewu", first: "Finda", grade: 7, school: "A School" };
const link = (id: string, name: string | null) => ({ student: { id, userId: `u-${id}`, currentGrade: 7, user: { name, schoolId: "school", school: { name: "A School" } } } });
const mark = (date: string, status: string, classId = "c1") => ({ date: new Date(`${date}T00:00:00Z`), status, classId });
const work = (id: string, submission: object | null, extra = {}) => ({ id, title: `Work ${id}`, dueAt: new Date("2026-12-09T00:00:00Z"), points: 20, Class: { subject: "MATH" }, submissions: submission ? [{ score: null, feedback: null, aiFeedback: null, turnedInAt: now, gradedAt: null, gradedBy: null, teacherApproved: false, autoReleasedAt: null, aiGrade: null, ...submission }] : [], ...extra });
beforeEach(() => { page.user = { id: "g1", role: "GUARDIAN" }; page.cookie = undefined; page.targets = new Map(); for (const table of Object.values(db)) { table.findMany.mockReset().mockResolvedValue([]); table.findFirst.mockReset().mockResolvedValue(null); } });

describe("which child", () => {
  it("keeps the chosen child of two, and reads only this parent's links", async () => {
    db.studentGuardian.findMany.mockResolvedValue([link("s1", "Finda Pewu"), link("s2", "Boima Pewu")]); page.cookie = "s2";
    const visitor = await parentVisitor(); expect(visitor.child?.first).toBe("Boima"); expect(db.studentGuardian.findMany.mock.calls[0][0].where).toEqual({ guardianId: "g1" });
  });
  it("a chosen child whose link has ended is not shown", async () => { db.studentGuardian.findMany.mockResolvedValue([link("s1", "Finda Pewu")]); page.cookie = "s2"; const visitor = await parentVisitor(); expect(visitor.children).toHaveLength(1); expect(visitor.child?.id).toBe("s1"); });
  it("no link means no child, and a failed read is not the same", async () => { expect(await parentVisitor()).toMatchObject({ children: [], child: null }); db.studentGuardian.findMany.mockRejectedValue(new Error("down")); expect(await parentVisitor()).toMatchObject({ children: null, child: null }); });
  it("sends everybody else away", async () => { page.user = { id: "t", role: "TEACHER" }; await expect(parentVisitor()).rejects.toThrow("redirect /"); page.user = null; await expect(parentVisitor()).rejects.toThrow("redirect /login"); });
});

describe("attendance", () => {
  it("gives one answer a day and never makes one up", () => {
    const days = attendanceDays([mark("2026-12-01", "ABSENT"), mark("2026-12-01", "PRESENT", "c2"), mark("2026-12-02", "LATE"), mark("2026-12-03", "EXCUSED"), mark("2026-12-04", "EXCUSED"), mark("2026-12-04", "ABSENT", "c2")]);
    expect(days.map((day) => day.state)).toEqual(["HERE", "LATE", "EXCUSED", "AWAY"]); expect(days[3].classId).toBe("c2"); expect(longestAway(days)).toBe(1); expect(attendanceDays([])).toEqual([]);
  });
  it("asks why only for days without a later message", async () => {
    db.attendance.findMany.mockResolvedValue([mark("2026-12-03", "ABSENT"), mark("2026-12-07", "ABSENT")]);
    expect(await awayWithoutWord("g1", child, now)).toHaveLength(2);
    db.guardianMessage.findFirst.mockResolvedValue({ sentAt: new Date("2026-12-04T08:00:00Z") });
    expect((await awayWithoutWord("g1", child, now)).map((day) => day.date)).toEqual(["2026-12-07"]);
  });
});

describe("schoolwork", () => {
  it("shows only a mark a teacher gave or approved", async () => {
    db.assignment.findMany.mockResolvedValue([work("ai", { score: 18, aiGrade: 90, autoReleasedAt: now }), work("ok", { score: 17, aiGrade: 85, teacherApproved: true, gradedBy: "t1", feedback: "Good work.", gradedAt: now }), work("todo", null)]);
    const found = await childSchoolwork(child, now);
    expect(found!.marked).toEqual([expect.objectContaining({ key: "a:ok", mark: 17, points: 20, words: "Good work." })]); expect(found!.waiting).toBe(1); expect(found!.toDo.map((row) => row.key)).toEqual(["a:todo"]);
  });
  it("does not show the software's words as the teacher's", async () => { db.assignment.findMany.mockResolvedValue([work("ok", { score: 17, teacherApproved: true, gradedBy: "t1", feedback: "Drafted.", aiFeedback: "Drafted." })]); expect((await childSchoolwork(child, now))!.marked[0].words).toBeNull(); });
  it("shows the teacher's own words with a homework mark, and none before the mark", async () => {
    const homework = (id: string, teacherScore: number | null) => ({ id, title: id, dueAt: null, createdAt: now, scheduledWorkId: null, contentId: null, Class: { id: "c1", name: "Grade 7", subject: "MATH" }, submissions: [{ id: `s-${id}`, submittedAt: now, teacherScore }] });
    db.homework.findMany.mockResolvedValue([homework("marked", 80), homework("sent", null)]); db.homeworkSubmission.findMany.mockResolvedValue([{ homeworkId: "marked", teacherNotes: " Check the last one. " }]);
    expect(await childSchoolwork(child, now)).toMatchObject({ waiting: 1, marked: [{ key: "h:marked", mark: 80, words: "Check the last one." }] });
    expect(db.homeworkSubmission.findMany.mock.calls[0][0].where).toEqual({ studentId: "s1", homeworkId: { in: ["marked"] }, teacherScore: { not: null } });
  });
  it("a child with no school is unknown, not a child with nothing to do", async () => { expect(await childSchoolwork({ ...child, schoolId: null }, now)).toBeNull(); });
  it.each([["demo-world-school-a", { gradeLevel: 7 }], ["school", {}]])("in %s, reads only the classes the child may see", async (schoolId, classes) => {
    const own = { ...child, schoolId }; await childSchoolwork(own, now); await childSubjects(own); await childTeachers(own);
    const where = db.assignment.findMany.mock.calls[0][0].where.Class; expect({ ...("gradeLevel" in where ? { gradeLevel: where.gradeLevel } : {}) }).toEqual(classes); expect(where.schoolId).toBe(schoolId);
    expect(db.enrollment.findMany.mock.calls.map(([query]) => query.where.Class)).toEqual([{ ...classes, schoolId }, { ...classes, schoolId, Teacher: { schoolId } }]);
  });
  it("leaves out work given to other pupils only", async () => { db.assignment.findMany.mockResolvedValue([work("x", null)]); page.targets = new Map([["x", ["someone"]]]); expect((await childSchoolwork(child, now))!.toDo).toEqual([]); });
  it("says how a subject is going only from an assessed result in that subject", async () => {
    db.enrollment.findMany.mockResolvedValue(["MATH", "LITERACY", "SCIENCE"].map((subject) => ({ Class: { subject } })));
    db.studentMasteryProfile.findMany.mockResolvedValue([{ subject: "MATH", proficiencyState: "BELOW_PROFICIENT", masteryState: "DEVELOPING" }, { subject: "LITERACY", proficiencyState: "PROFICIENT", masteryState: "MASTERED" }]);
    expect(await childSubjects(child)).toEqual([{ subject: "LITERACY", state: "WELL" }, { subject: "MATH", state: "PRACTICE" }, { subject: "SCIENCE", state: null }]);
    expect(db.studentMasteryProfile.findMany.mock.calls[0][0].where).toEqual({ studentId: "s1", lastAssessedAt: { not: null } });
  });
});

it("lists each teacher once and skips a class with no teacher", async () => {
  db.enrollment.findMany.mockResolvedValue([{ Class: { id: "c1", subject: "MATH", teacherId: "t1", Teacher: { name: "Ms K" } } }, { Class: { id: "c2", subject: "SCIENCE", teacherId: "t1", Teacher: { name: "Ms K" } } }, { Class: { id: "c3", subject: "ART", teacherId: null, Teacher: null } }]);
  expect(await childTeachers(child)).toEqual([{ id: "t1", name: "Ms K", classIds: ["c1", "c2"], subjects: ["MATH", "SCIENCE"] }]);
});
it("one part that cannot be read does not hide the others", async () => { db.attendance.findMany.mockRejectedValue(new Error("down")); const home = await childHome("g1", child, now); expect(home).toMatchObject({ today: "2026-12-07", week: null, away: null, lessons: [], messages: [] }); expect(home.work?.toDo).toEqual([]); });
