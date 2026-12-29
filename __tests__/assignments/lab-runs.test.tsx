// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The teacher reads what the pupil did in the lesson's lab beside the answers. It must be that pupil's own work. */
const flag = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => flag.on }));
import { LabRuns } from "@/components/teacher/LabRuns";
import { checkpointSession, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import { solidsDefinition } from "@/lib/interactive-labs/v2/definitions/solids";
import { loadLabRuns } from "@/lib/teacher/labRuns";

const [first] = solidsDefinition.checks;
const saved = (extra: object = {}) => ({ ...checkpointSession({
  sessionId: "run-1", labId: solidsDefinition.id, labVersion: solidsDefinition.version, learnerId: "user-1", tenantId: "s-1", mode: "GUIDED",
  completedChecks: [first.id], retries: 2, hints: 0, state: { ...initializeLab(solidsDefinition), completedChecks: [first.id], retries: 2 },
}), updatedAt: "2027-01-12T09:00:00.000Z", ...extra });
const run = (extra: object = {}) => ({ id: "run-1", labId: solidsDefinition.id, studentId: "user-1", scheduledWorkId: "lesson-1", schoolId: "s-1", observations: saved(), aiAnalysis: null, ...extra });
const right = (checkId: string, extra: object = {}) => ({ attemptId: `run-1:${checkId}`, schoolId: "s-1", learner: { studentUserId: "user-1" }, activity: { activityId: solidsDefinition.id, activityVersion: solidsDefinition.version }, performance: { correct: true, score: 1 }, ...extra });
const handedIn = { submissionId: "h-1", classId: "c-1", scheduledWorkId: "lesson-1" as string | null, pupilUserId: "user-1" };

const lesson = (extra: object = {}) => ({ id: "lesson-1", classId: "c-1", suggestedLabs: [{ labId: solidsDefinition.id }, { labId: "old-lab" }], ...extra });

// The database double returns every row whatever it is asked for, so the reader's own checks have to hold.
let sessions: any[], lessons: any[];
const db = { scheduledWork: { findMany: vi.fn(async () => lessons) }, labSession: { findMany: vi.fn(async () => sessions) }, virtualLab: { findMany: vi.fn(async () => [{ labId: "old-lab", title: "Growing beans" }]) } };
const read = async (row = handedIn) => (await loadLabRuns(db as any, "s-1", [row])).get(row.submissionId);
beforeEach(() => { vi.clearAllMocks(); flag.on = true; sessions = [run()]; lessons = [lesson()]; });

describe("the pupil's lab work beside their homework", () => {
  it("shows what was done, without a score or an answer key", async () => {
    const runs = await read();
    expect(runs).toEqual([{ title: solidsDefinition.title ?? "Lab", state: "started", lastWorkedAt: "2027-01-12T09:00:00.000Z", wrongTries: 2,
      checks: solidsDefinition.checks.map((check) => ({ prompt: check.prompt, done: check.id === first.id })) }]);
    expect(JSON.stringify(runs)).not.toMatch(/score|"answer"|hint/i);
  });

  it.each([
    ["another pupil", { studentId: "user-2" }],
    ["another lesson", { scheduledWorkId: "lesson-2" }],
    ["no lesson", { scheduledWorkId: null }],
    ["another school", { schoolId: "s-2" }],
    ["a lab that the lesson does not list", { labId: "series-circuit-ohms-law", observations: null }],
  ])("never shows a run of %s", async (_who, extra) => {
    sessions = [run(extra)];
    expect(await read()).toBeUndefined();
  });

  it("asks the database for this school, lesson and pupil only", async () => {
    await read();
    expect((db.labSession.findMany.mock.calls as any)[0][0].where).toEqual({ schoolId: "s-1", scheduledWorkId: { in: ["lesson-1"] }, studentId: { in: ["user-1"] } });
    expect((db.scheduledWork.findMany.mock.calls as any)[0][0].where).toEqual({ id: { in: ["lesson-1"] }, class: { schoolId: "s-1" } });
  });

  it("shows nothing when the lesson belongs to another class, or cannot be found in this school", async () => {
    lessons = [lesson({ classId: "c-2" })];
    expect(await read()).toBeUndefined();
    lessons = [];
    expect(await read()).toBeUndefined();
    expect(db.labSession.findMany).not.toHaveBeenCalled();
  });

  it.each([[null], ["text"], [[null, "x", {}]]])("shows no run when the lesson's list of labs is %j", async (suggestedLabs) => {
    lessons = [lesson({ suggestedLabs })];
    expect(await read()).toBeUndefined();
  });

  it("does not look for labs when the homework has no lesson, or labs are switched off", async () => {
    sessions = [run({ scheduledWorkId: null })];
    expect(await read({ ...handedIn, scheduledWorkId: null })).toBeUndefined();
    flag.on = false;
    expect(await read()).toBeUndefined();
    expect(db.scheduledWork.findMany).not.toHaveBeenCalled();
  });

  it.each([["pupil", { learnerId: "user-2" }], ["school", { tenantId: "s-2" }], ["session", { sessionId: "run-2" }], ["lab version", { labVersion: "0.0.1" }]])("does not present saved work that names another %s", async (_what, extra) => {
    sessions = [run({ observations: saved(extra) })];
    expect(await read()).toEqual([{ title: solidsDefinition.title ?? "Lab", state: "unreadable", lastWorkedAt: null, checks: [], wrongTries: 0 }]);
  });

  it("tells a lab nobody opened from a finished one and from an older lab", async () => {
    sessions = [run({ observations: null }), run({ observations: saved({ mode: "COMPLETE" }) }), run({ labId: "old-lab", observations: { note: "tall" } })];
    expect((await read())!.map((one) => [one.title, one.state])).toEqual([[solidsDefinition.title ?? "Lab", "not_started"], [solidsDefinition.title ?? "Lab", "finished"], ["Growing beans", "unreadable"]]);
  });

  it("keeps two pupils of one lesson apart", async () => {
    sessions = [run(), run({ id: "run-2", studentId: "user-2", observations: null })];
    const runs = await loadLabRuns(db as any, "s-1", [handedIn, { ...handedIn, submissionId: "h-2", pupilUserId: "user-2" }]);
    expect([runs.get("h-1")!.map((one) => one.state), runs.get("h-2")!.map((one) => one.state)]).toEqual([["started"], ["not_started"]]);
  });
});

describe("a lab that the pupil started again", () => {
  const [, second, third] = solidsDefinition.checks;
  const again = (...items: object[]) => { sessions = [run({ aiAnalysis: { interactiveLabEvidence: items } })]; };
  it("still shows what was done before, apart from what is done now, and without a score", async () => {
    again(right(first.id), right(second.id), right(third.id, { performance: { correct: false, score: 0 } }));
    const runs = await read(), page = renderToStaticMarkup(<LabRuns runs={runs} />);
    expect(runs![0].checks.slice(0, 3)).toEqual([{ prompt: first.prompt, done: true }, { prompt: second.prompt, done: false, before: true }, { prompt: third.prompt, done: false }]);
    expect(page).toContain("The pupil started this lab again. 1 task was done before that."); expect(page).toContain("Done before starting again: ");
    expect(page).toContain(`1 of ${solidsDefinition.checks.length} tasks done`); expect(JSON.stringify(runs)).not.toMatch(/score/i);
  });
  it.each([["pupil", { learner: { studentUserId: "user-2" } }], ["school", { schoolId: "s-2" }], ["session", { attemptId: `run-2:${second.id}` }], ["lab", { activity: { activityId: "other", activityVersion: solidsDefinition.version } }], ["lab version", { activity: { activityId: solidsDefinition.id, activityVersion: "0.0.1" } }]])("does not use a record of another %s", async (_what, extra) => {
    again(right(second.id, extra)); expect((await read())![0].checks.some((check) => check.before)).toBe(false);
  });
  it.each([[null], ["text"], [{ interactiveLabEvidence: "x" }], [{ interactiveLabEvidence: [null, 1, {}] }]])("shows the run when the record is %j", async (aiAnalysis) => {
    sessions = [run({ aiAnalysis })]; expect((await read())![0].state).toBe("started");
  });
});

describe("the words on the marking page", () => {
  it("names the tasks and says that the lab gives no points", async () => {
    const page = renderToStaticMarkup(<LabRuns runs={await read()} />);
    expect(page).toContain(`1 of ${solidsDefinition.checks.length} tasks done, last worked on 12 January.`);
    expect(page).toContain("2 tries were not right.");
    expect(page).toContain("The lab gives no points. Mark the written answers.");
    expect(page).not.toMatch(/<(input|button|form)/);
  });
  it("is absent when the lesson has no lab", () => expect(renderToStaticMarkup(<LabRuns />)).toBe(""));
});
