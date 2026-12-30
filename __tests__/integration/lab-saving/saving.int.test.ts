import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";

/** Saving lab work on a real database: the row lock, repeats, reviewed work, and the way to the teacher's page. */
const h = vi.hoisted(() => ({ actor: "pupil-A" }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => true }));
vi.mock("@/lib/learner-experience/labExperience", async (original) => ({ ...(await original<object>()), isCertifiedStudentLab: () => true }));

const LAB = "g4-solid-figures";
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_LAB_SAVING_DB_TEST === "1" && url.hostname === "127.0.0.1" && ["55432", "54329"].includes(url.port) && /^\/lab_saving_t1_\d+$/.test(url.pathname) && /^[1-9]$/.test(url.searchParams.get("connection_limit") ?? ""); } catch { /* Local only. */ }
if (process.env.LL_LAB_SAVING_DB_TEST === "1" && !admitted) throw Error("Lab saving needs its own loopback database");

describe.skipIf(!admitted)("saving lab work on a real database", () => {
  let db: PrismaClient, post: typeof import("@/app/api/student/interactive-labs/[labId]/events/route").POST, saved: typeof import("@/lib/student/labSession").loadSavedLab;
  let definition: any, sessionId = "", n = 0;
  const sphere = { type: "select", objectId: "sphere" }, cube = { type: "select", objectId: "cube" }, check = { type: "check", checkId: "select-sphere", response: {} };
  const send = async (batchId: string, revision: string | null, actions: unknown[]) => { const res = await post(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify({ sessionId, labVersion: definition.version, batchId, revision, actions }) }), { params: { labId: LAB } }); return { status: res.status, body: await res.json() }; };
  const row = () => db.labSession.findUniqueOrThrow({ where: { id: sessionId } });
  const pupil = { id: "pupil-A", schoolId: "school-A" };

  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: post } = await import("@/app/api/student/interactive-labs/[labId]/events/route")); ({ loadSavedLab: saved } = await import("@/lib/student/labSession"));
    definition = (await import("@/lib/interactive-labs/v2/registry")).getInteractiveLabDefinition(LAB);
    await db.school.create({ data: { id: "school-A", name: "Sample A" } });
    await db.user.create({ data: { id: "teacher-A", role: "TEACHER", schoolId: "school-A", email: "teacher-a@example.invalid" } });
    for (const id of ["A", "B"]) { await db.user.create({ data: { id: `pupil-${id}`, role: "STUDENT", schoolId: "school-A", email: `pupil-${id}@example.invalid` } }); await db.student.create({ data: { id: `record-${id}`, userId: `pupil-${id}`, currentGrade: 4 } }); }
    await db.class.create({ data: { id: "class-A", schoolId: "school-A", teacherId: "teacher-A", name: "Sample", subject: "MATH", gradeLevel: 4 } });
    await db.curriculumContent.create({ data: { contentId: "lesson-A", subject: "MATH", grade: 4, contentType: "lesson", status: "published", version: "sample", payload: {} } });
  });
  beforeEach(async () => {
    n += 1; h.actor = "pupil-A";
    await db.enrollment.upsert({ where: { studentId_classId: { studentId: "record-A", classId: "class-A" } }, create: { studentId: "record-A", classId: "class-A" }, update: {} });
    await db.scheduledWork.create({ data: { id: `work-${n}`, contentId: "lesson-A", classId: "class-A", createdById: "teacher-A", scheduledDate: new Date(), suggestedLabs: [{ labId: LAB, labVersion: definition.version, title: "Solids", runtime: "INTERACTIVE_V2" }] } });
    const { createLessonSessions } = await import("@/lib/labs/createLessonSessions");
    await createLessonSessions({ labId: LAB, scheduledWorkId: `work-${n}`, schoolId: "school-A", userIds: ["pupil-A", "pupil-B"] });
    sessionId = (await db.labSession.findFirstOrThrow({ where: { scheduledWorkId: `work-${n}`, studentId: "pupil-A" } })).id;
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });

  it("of eight different saves built on the same work, keeps exactly one", async () => {
    for (let round = 0; round < 5; round++) {
      const revision = ((await row()).observations as any)?.updatedAt ?? null;
      const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => send(`round${round}-save${i}`, revision, [i % 2 ? cube : sphere])));
      expect(answers.map((a) => a.status).sort()).toEqual([200, ...Array(7).fill(409)]);
      const won = answers.findIndex((a) => a.status === 200);
      expect((await row()).observations).toMatchObject({ batchId: `round${round}-save${won}`, state: { selectedObjectId: won % 2 ? "cube" : "sphere" } });
      await new Promise((done) => setTimeout(done, 3));
    }
  });
  it("does one save once when it arrives six times together", async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, () => send("the-same-save", null, [sphere, check])));
    expect(answers.map((a) => a.status)).toEqual(Array(6).fill(200)); expect(new Set(answers.map((a) => a.body.revision)).size).toBe(1);
    expect(((await row()).aiAnalysis as any).interactiveLabEvidence).toHaveLength(1);
  });
  it("goes from the linked lesson to the saved work, back to the pupil, and on to the teacher", async () => {
    const first = await saved(pupil, definition, { scheduledWorkId: `work-${n}` }); expect(first).toMatchObject({ sessionId, revision: null });
    const { body } = await send("first-save-1", null, [cube, sphere, check]);
    expect(await saved(pupil, definition, { scheduledWorkId: `work-${n}` })).toMatchObject({ sessionId, revision: body.revision, state: { completedChecks: ["select-sphere"] } });
    const { loadLabRuns } = await import("@/lib/teacher/labRuns");
    const runs = await loadLabRuns(db, "school-A", [{ submissionId: "handed-in", classId: "class-A", scheduledWorkId: `work-${n}`, pupilUserId: "pupil-A" }]);
    expect(runs.get("handed-in")).toHaveLength(1); expect(runs.get("handed-in")![0].checks.filter((c) => c.done)).toHaveLength(1);
    expect(await db.studentMasteryProfile.count()).toBe(0); expect((await row()).score).toBeNull();
  });
  it("saves nothing for another pupil or a pupil who left the class", async () => {
    h.actor = "pupil-B"; expect((await send("other-pupil-1", null, [sphere])).status).toBe(403);
    h.actor = "pupil-A"; await db.enrollment.deleteMany({ where: { studentId: "record-A" } });
    expect((await send("left-class-1", null, [sphere])).status).toBe(403); expect(await saved(pupil, definition)).toBeNull(); expect((await row()).observations).toBeNull();
  });
  it("keeps the work but closes it when the teacher takes the lab off the lesson", async () => {
    const { body } = await send("before-unlink", null, [sphere]); const kept = await row();
    await db.scheduledWork.update({ where: { id: `work-${n}` }, data: { suggestedLabs: [] } });
    expect((await send("after-unlink", body.revision, [cube])).status).toBe(403); expect(await saved(pupil, definition, { scheduledWorkId: `work-${n}` })).toBeNull(); expect(await row()).toEqual(kept);
  });
  it("leaves work alone once the teacher has reviewed it", async () => {
    const { body } = await send("before-review", null, [sphere, check]);
    await db.labSession.update({ where: { id: sessionId }, data: { score: 80, teacherFeedback: "Good, clear work." } }); const reviewed = await row();
    expect((await send("after-review", body.revision, [{ type: "reset" }])).status).toBe(409); expect(await row()).toEqual(reviewed);
  });
});
