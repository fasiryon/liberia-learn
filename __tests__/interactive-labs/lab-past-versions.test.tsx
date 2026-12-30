import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A lab that pupils used gets a new version. What they did stays readable, and the teacher can put the new one on the lesson. */
const LAB = "mount-coffee-hydropower", NOW = "2.0.0";
const h = vi.hoisted(() => ({ on: true, rows: [] as any[], made: [] as any[] }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => h.on }));
vi.mock("@/lib/learner-experience/labExperience", async (original) => ({ ...(await original<object>()), isCertifiedStudentLab: () => true }));
vi.mock("@/lib/interactive-labs/v2/registry", async (original) => {
  const real = await original<any>();
  return { ...real, getInteractiveLabDefinition: (id: string) => { const lab = real.getInteractiveLabDefinition(id); return id === "mount-coffee-hydropower" ? { ...lab, version: "2.0.0", title: "Mount Coffee control room", checks: [] } : lab; } };
});
vi.mock("@/lib/db", () => {
  const db: any = { $executeRaw: async () => 1, $transaction: async (run: any) => run(db), labSession: { findMany: async () => h.rows, createMany: async ({ data }: any) => { h.made.push(...data); return { count: data.length }; } } };
  return { prisma: db };
});
import { EarlierLabWork } from "@/components/learner-experience/EarlierLabWork";
import { LabRuns } from "@/components/teacher/LabRuns";
import { hydropowerDefinition } from "@/lib/interactive-labs/v2/definitions/hydropower";
import { readPastWork } from "@/lib/interactive-labs/v2/pastVersions";
import { linkedLabQuestions, outdatedLinkedLabs } from "@/lib/interactive-labs/v2/writtenQuestions";
import { createLessonSessions } from "@/lib/labs/createLessonSessions";
import { loadEarlierLabWork } from "@/lib/student/labSession";
import { loadLabRuns } from "@/lib/teacher/labRuns";

const saved = (extra: object = {}) => ({ sessionId: "run-1", labId: LAB, labVersion: "1.1.0", learnerId: "user-1", tenantId: "s-1", mode: "GUIDED", state: {}, completedChecks: ["trace-water"], retries: 2, hints: 0, updatedAt: "2027-01-12T09:00:00.000Z", ...extra });
const row = (extra: object = {}, work: object | null = {}) => ({ id: "run-1", labId: LAB, studentId: "user-1", scheduledWorkId: "lesson-1", schoolId: "s-1", observations: work && saved(work), aiAnalysis: null, teacherFeedback: null, ...extra });
const pupil = { id: "user-1", schoolId: "s-1" }, lab = { id: LAB, version: NOW };
const teacherSees = async () => {
  const db = { scheduledWork: { findMany: async () => [{ id: "lesson-1", classId: "c-1", suggestedLabs: [{ labId: LAB }] }] }, labSession: { findMany: async () => h.rows }, virtualLab: { findMany: async () => [] } };
  return (await loadLabRuns(db as any, "s-1", [{ submissionId: "h-1", classId: "c-1", scheduledWorkId: "lesson-1", pupilUserId: "user-1" }])).get("h-1");
};
beforeEach(() => { Object.assign(h, { on: true, rows: [row()], made: [] }); });

describe("work saved in a version that was replaced", () => {
  it("keeps the exact words of the tasks as they were", () => {
    const past = readPastWork(row(), NOW)!;
    if (hydropowerDefinition.version === "1.1.0") expect(past.lab.checks).toEqual(hydropowerDefinition.checks.map(({ id, prompt }) => ({ id, prompt })));
    expect(past.lab.checks).toHaveLength(5);
  });
  it("is readable for the teacher, with the version said in words", async () => {
    const runs = (await teacherSees())!;
    expect(runs).toEqual([expect.objectContaining({ title: "Mount Coffee hydropower", state: "started", earlierVersion: true, wrongTries: 2, lastWorkedAt: "2027-01-12T09:00:00.000Z" })]);
    expect(runs[0].checks.map((check) => check.done)).toEqual([true, false, false, false, false]);
    const page = renderToStaticMarkup(<LabRuns runs={runs} />);
    expect(page).toContain("earlier version of the lab"); expect(page).toContain("Done: Trace the water"); expect(page).not.toContain("cannot be shown");
  });
  it("is readable for the pupil, with what the teacher wrote", async () => {
    h.rows = [row({ teacherFeedback: "Good tracing." })];
    const works = await loadEarlierLabWork(pupil, lab), page = renderToStaticMarkup(<EarlierLabWork works={works} />);
    expect(page).toContain("1 of 5 tasks done"); expect(page).toContain("12 January 2027"); expect(page).toContain("Good tracing.");
    expect(page).not.toContain("<button"); expect(page).not.toMatch(/score|mark/i);
    expect(renderToStaticMarkup(<EarlierLabWork works={[]} />)).toBe("");
  });
  it.each([
    ["another pupil", {}, { learnerId: "user-2" }], ["another school", {}, { tenantId: "s-2" }], ["another session", {}, { sessionId: "run-9" }], ["another lab", {}, { labId: "g9-heart" }],
    ["a row of another pupil", { studentId: "user-2" }, { learnerId: "user-2" }], ["an unknown version", {}, { labVersion: "0.0.1" }], ["today's version", {}, { labVersion: NOW }], ["no list of tasks", {}, { completedChecks: "all" }], ["nothing saved", {}, null],
  ])("shows the pupil nothing from %s", async (_what, extra, work) => {
    h.rows = [row(extra, work)]; expect(await loadEarlierLabWork(pupil, lab)).toEqual([]);
  });
  it("still tells the teacher when work cannot be read, and shows nothing while labs are off", async () => {
    h.rows = [row({}, { labVersion: "0.0.1" })]; expect((await teacherSees())![0].state).toBe("unreadable");
    h.on = false; h.rows = [row()]; expect(await loadEarlierLabWork(pupil, lab)).toEqual([]);
  });
});

describe("a teacher's link to the old version", () => {
  const old = { labId: LAB, labVersion: "1.1.0", title: "Mount Coffee hydropower", runtime: "INTERACTIVE_V2" };
  it("gives no questions, and is named so that the page can say so", () => {
    expect(linkedLabQuestions([old], 9)).toEqual([]);
    expect(outdatedLinkedLabs([old])).toEqual([{ labId: LAB, title: "Mount Coffee control room" }]);
    expect(outdatedLinkedLabs([{ ...old, labVersion: NOW }, { labId: LAB }, null])).toEqual([]); expect(outdatedLinkedLabs(null)).toEqual([]);
  });
  it("when renewed, gives a new session only to pupils whose saved work is from the old version", async () => {
    h.rows = [row(), row({ id: "run-2", studentId: "user-2" }, null), row({ id: "run-3", studentId: "user-3" }, { labVersion: NOW })];
    const input = { labId: LAB, scheduledWorkId: "lesson-1", schoolId: "s-1", userIds: ["user-1", "user-2", "user-3", "user-4"] };
    await createLessonSessions({ ...input, labVersion: NOW });
    expect(h.made.map((made) => made.studentId)).toEqual(["user-1", "user-4"]);
  });
  it("does not add a second new session when the button is pressed again", async () => {
    h.rows = [row(), row({ id: "run-5" }, null)];
    expect(await createLessonSessions({ labId: LAB, scheduledWorkId: "lesson-1", schoolId: "s-1", userIds: ["user-1"], labVersion: NOW })).toEqual({ count: 0 });
  });
});
