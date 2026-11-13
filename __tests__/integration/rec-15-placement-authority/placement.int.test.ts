import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ generated: false, serial: 0, completion: vi.fn() }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: h.completion }));
vi.mock("@/lib/placement-notifications", () => ({ notifyPlacementConfirmation: vi.fn().mockResolvedValue(undefined) }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_15_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec15_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch {}
if ((process.env.LL_REC_15_DB_TEST === "1" || process.env.LL_REC_NATIVE_EXPECTED === "15") && !admitted) throw Error("REC-15 requires own loopback PostgreSQL database/pool2");
describe.skipIf(!admitted)("REC-15 actual placement advisory and human authority boundary", () => {
  let db: PrismaClient; let sessions: typeof import("@/lib/placementAuthority/sessionService");
  let decisions: typeof import("@/lib/placementAuthority/decisionService"); let serial = 0;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "AZURE_OPENAI_API_KEY"]) vi.stubEnv(key, "");
    ({ prisma: db } = await import("@/lib/db")); sessions = await import("@/lib/placementAuthority/sessionService"); decisions = await import("@/lib/placementAuthority/decisionService");
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: "Synthetic only" } });
      for (const role of ["ADMIN", "TEACHER"] as const) await db.user.create({ data: { id: `${role}-${suffix}`, role, schoolId: `school-${suffix}`, email: `${role}-${suffix}@example.invalid` } });
    }
  });
  beforeEach(() => { h.generated = false; h.completion.mockReset().mockImplementation(async () => {
    if (!h.generated) throw Error("Synthetic provider outage; exercise actual fallback bank");
    return { content: JSON.stringify({ question: `Synthetic generated mathematics item ${++h.serial}`, options: ["A", "B", "C", "D"], correctAnswer: 0, explanation: "Synthetic only" }) };
  }); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  async function learner(grade = 4) {
    const id = `profile-${++serial}`; const userId = `user-${serial}`;
    const user = await db.user.create({ data: { id: userId, email: `${userId}@example.invalid`, role: "STUDENT", schoolId: "school-A" } });
    await db.student.create({ data: { id, userId, currentGrade: grade } }); return { id, user };
  }
  async function fixture() {
    const student = await learner(); const result = await db.placementTest.create({ data: { studentId: student.id, source: "server_session", scoringVersion: "placement.grade.v1", band: "10-12", levelLabel: "Synthetic diagnostic", estimatedGrade: 12, rawScore: 10, totalQuestions: 10 } });
    return { ...student, result };
  }
  const actor = (role: "ADMIN" | "TEACHER", suffix = "A") => ({ id: `${role}-${suffix}`, role, schoolId: `school-${suffix}` });
  async function completeGenerated(grade: number, generated: boolean) {
    const student = await learner(grade); h.generated = generated; const started = await sessions.startOrResumeSession(student.user);
    for (let index = 0; index < 10; index++) {
      const issued = await sessions.issueNextItem(student.user, started.sessionId);
      expect(issued.item).not.toHaveProperty("correctIndex"); expect(issued.item).not.toHaveProperty("explanation");
      const stored = await db.placementSessionItem.findUniqueOrThrow({ where: { id: issued.item.id } });
      await sessions.submitResponse(student.user, started.sessionId, { itemId: stored.id, itemVersion: stored.itemVersion, selectedIndex: stored.correctIndex, operationId: `rec15-${student.id}-${index}` });
    }
    const response = await sessions.completeSession(student.user, started.sessionId);
    const result = await db.placementTest.findUniqueOrThrow({ where: { id: response.placementId } });
    expect(response).toMatchObject({ status: "COMPLETED", officialPlacement: "pending_review", correctAnswers: 10, totalQuestions: 10 });
    expect(response).not.toHaveProperty("estimatedGrade"); expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(grade);
    expect(await db.placementDecision.count({ where: { placementTestId: result.id } })).toBe(0); expect(await db.studentMasteryProfile.count()).toBe(0); expect(await db.grade.count()).toBe(0);
    return { ...student, result, sessionId: started.sessionId };
  }
  it("the actual 25-item fallback bank yields advisory grade11 for ten perfect responses and leaves Grade4 unchanged", async () => {
    const { PLACEMENT_ITEM_BANK } = await import("@/lib/placementAuthority/itemBank"); expect(PLACEMENT_ITEM_BANK).toHaveLength(25);
    const completed = await completeGenerated(4, false); expect(completed.result).toMatchObject({ estimatedGrade: 11, scoringVersion: "placement.grade.v1", teacherDecision: null });
    expect((await db.placementSessionItem.findMany({ where: { sessionId: completed.sessionId } })).every(item => item.subject === "mathematics" && item.source === "item_bank")).toBe(true);
  });
  it("ten synthetic generated mathematics responses can recommend12 while Grade9 remains unchanged", async () => {
    const completed = await completeGenerated(9, true); expect(completed.result).toMatchObject({ estimatedGrade: 12, scoringVersion: "placement.grade.v1", teacherDecision: null });
    expect((await db.placementSessionItem.findMany({ where: { sessionId: completed.sessionId } })).every(item => item.subject === "mathematics" && item.source === "ai_generated")).toBe(true);
  });
  it("completing an already completed session replays without another result or official mutation", async () => {
    const completed = await completeGenerated(4, false); const response = await sessions.completeSession(completed.user, completed.sessionId);
    expect(response.replayed).toBe(true); expect(response.placementId).toBe(completed.result.id); expect(await db.placementTest.count({ where: { studentId: completed.id } })).toBe(1);
  });
  it("teacher endorsements and adjustments are append-only advice and never set currentGrade", async () => {
    const student = await fixture();
    await decisions.recordPlacementReview(actor("TEACHER"), student.result.id, { recommendation: "endorse" });
    await decisions.recordPlacementReview(actor("TEACHER"), student.result.id, { recommendation: "adjust", recommendedGrade: 5, note: "Synthetic teacher review requires a broader diagnostic assessment." });
    expect(await db.placementReview.count({ where: { placementTestId: student.result.id } })).toBe(2);
    expect(await db.placementTest.findUniqueOrThrow({ where: { id: student.result.id } })).toEqual(student.result);
    expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(4);
  });
  it("a student cannot confirm their own diagnostic recommendation", async () => {
    const student = await fixture(); await expect(decisions.confirmOfficialPlacement(student.user, student.result.id, { finalGrade: 12 })).rejects.toMatchObject({ status: 403 });
    expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(4);
  });
  it("a platform-flagged teacher still lacks official school-admin grade authority", async () => {
    const student = await fixture(); await expect(decisions.confirmOfficialPlacement({ ...actor("TEACHER"), isPlatformAdmin: true }, student.result.id, { finalGrade: 12 })).rejects.toMatchObject({ status: 403 });
    expect(await db.placementDecision.count({ where: { placementTestId: student.result.id } })).toBe(0);
  });
  it("another school's administrator cannot confirm the result", async () => {
    const student = await fixture(); await expect(decisions.confirmOfficialPlacement(actor("ADMIN", "B"), student.result.id, { finalGrade: 12 })).rejects.toMatchObject({ status: 404 });
    expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(4);
  });
  it("only an explicit legitimate school-admin decision changes grade and preserves diagnostic evidence", async () => {
    const student = await fixture(); const result = await decisions.confirmOfficialPlacement(actor("ADMIN"), student.result.id, { finalGrade: 5, reason: "Synthetic broader evidence supports this human placement override." });
    expect(result.officialGradeChanged).toBe(true); expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(5);
    expect(await db.placementTest.findUniqueOrThrow({ where: { id: student.result.id } })).toMatchObject({ estimatedGrade: 12, scoringVersion: "placement.grade.v1", teacherDecision: "overridden", reviewedBy: "ADMIN-A" });
    expect(await db.auditLog.count({ where: { action: "placement.official.confirmed", resourceId: student.result.id, schoolId: "school-A", userId: "ADMIN-A" } })).toBe(1);
  });
  it("an official decision replays identically and rejects a conflicting later grade", async () => {
    const student = await fixture(); await decisions.confirmOfficialPlacement(actor("ADMIN"), student.result.id, { finalGrade: 12 });
    expect((await decisions.confirmOfficialPlacement(actor("ADMIN"), student.result.id, { finalGrade: 12 })).replayed).toBe(true);
    await expect(decisions.confirmOfficialPlacement(actor("ADMIN"), student.result.id, { finalGrade: 11, reason: "A later conflicting decision must not overwrite the first one." })).rejects.toMatchObject({ status: 409 });
    expect(await db.placementDecision.count({ where: { placementTestId: student.result.id } })).toBe(1);
  });
  it("a failed grade update rolls back decision and result-summary mutations atomically", async () => {
    const student = await fixture();
    await db.$executeRawUnsafe('CREATE FUNCTION rec15_refuse_grade() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic grade refusal\'; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec15_grade_failure BEFORE UPDATE ON "Student" FOR EACH ROW EXECUTE FUNCTION rec15_refuse_grade()');
    try { await expect(decisions.confirmOfficialPlacement(actor("ADMIN"), student.result.id, { finalGrade: 12 })).rejects.toThrow(); expect(await db.placementDecision.count({ where: { placementTestId: student.result.id } })).toBe(0); expect(await db.placementTest.findUniqueOrThrow({ where: { id: student.result.id } })).toEqual(student.result); expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(4); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec15_grade_failure ON "Student"'); await db.$executeRawUnsafe('DROP FUNCTION rec15_refuse_grade()'); }
  });
  it("an incomplete session cannot manufacture a recommendation or official placement", async () => {
    const student = await learner(); const session = await sessions.startOrResumeSession(student.user);
    await expect(sessions.completeSession(student.user, session.sessionId)).rejects.toMatchObject({ status: 409 });
    expect(await db.placementTest.count({ where: { studentId: student.id } })).toBe(0); expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).currentGrade).toBe(4);
  });
});
