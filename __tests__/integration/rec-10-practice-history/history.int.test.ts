import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", generate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/serverFlags", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/serverFlags")>(), isAdaptiveEngineEnabled: () => true }));
vi.mock("@/lib/adaptive/practiceGenerator", () => ({ generateTargetedPracticeWithUsage: h.generate }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_10_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec10_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Native loopback only. */ }
if (process.env.LL_REC_10_DB_TEST === "1" && !admitted) throw Error("REC-10 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-10 durable provisional practice advice", () => {
  let db: PrismaClient;
  let submit: typeof import("@/app/api/student/adaptive/submit/route").POST;
  let practice: typeof import("@/app/api/student/adaptive/practice/route").POST;
  let seal: typeof import("@/lib/adaptive/practiceSession").sealAdaptivePracticeSession;
  let strand: string; let suffix = "A"; let counter = 0; let secret: string;
  const questions = Array.from({ length: 5 }, (_, index) => ({ id: `q-${index}`, prompt: `Synthetic question ${index}`, options: ["Wrong", "Correct", "Other", "Other"], correctIndex: 1, explanation: "Synthetic explanation", hintText: "Synthetic hint" }));
  const correct = [1, 1, 1, 1, 1]; const incorrect = [0, 0, 0, 0, 0];
  beforeAll(async () => {
    secret = randomUUID(); vi.stubEnv("NEXTAUTH_SECRET", secret); vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    vi.stubEnv("UPSTASH_REDIS_REST_URL", ""); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    ({ prisma: db } = await import("@/lib/db")); ({ POST: submit } = await import("@/app/api/student/adaptive/submit/route")); ({ POST: practice } = await import("@/app/api/student/adaptive/practice/route")); ({ sealAdaptivePracticeSession: seal } = await import("@/lib/adaptive/practiceSession"));
    for (const [id, grade] of [["A", 4], ["B", 9]] as const) {
      await db.school.create({ data: { id: `school-${id}`, name: `Synthetic ${id}` } });
      await db.user.create({ data: { id: `student-${id}`, role: "STUDENT", schoolId: `school-${id}`, email: `student-${id}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${id}`, userId: `student-${id}`, currentGrade: grade } });
    }
  });
  beforeEach(async () => {
    suffix = "A"; h.actor = "student-A"; counter++; strand = `rec10-${counter}-A`; vi.stubEnv("NEXTAUTH_SECRET", secret);
    h.generate.mockReset().mockImplementation(async (gap, tier) => ({ practice: { strand: gap.strand, difficultyTier: tier, questions, generatedAt: new Date() }, estimatedCostUSD: 0, tokensUsed: 0, hadFallback: false }));
    for (const id of ["A", "B"]) await db.strandCatalog.create({ data: { subject: id === "A" ? "MATH" : "SCIENCE", strandKey: `rec10-${counter}-${id}`, name: "Synthetic test-only strand", gradeBand: id === "A" ? "G4_6" : "G7_9" } });
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const issue = (tier: "remedial" | "standard" | "stretch" = "remedial") => {
    const input = { userId: h.actor, strandCode: strand, questions, context: { schoolId: `school-${suffix}`, subject: suffix === "A" ? "MATH" : "SCIENCE", grade: suffix === "A" ? 4 : 9, difficultyTier: tier } };
    return seal(input);
  };
  const send = (issued: { token: string; practiceSetId: string }, answers = correct, token = issued.token) => submit(new NextRequest("http://localhost/api/student/adaptive/submit", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `adaptive_practice_session=${token}` }, body: JSON.stringify({ strandCode: strand, practiceSetId: issued.practiceSetId, answers, correctAnswers: answers, subject: "FORGED", grade: 12, difficultyTier: "stretch" }) }));
  const rows = (id: string) => db.auditLog.findMany({ where: { action: "student.adaptive.attempt.submitted", resourceId: id } });
  const generate = () => practice(new NextRequest("http://localhost/api/student/adaptive/practice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ strandCode: strand, difficultyTier: "stretch" }) }));
  const generated = async () => {
    const response = await generate(); expect(response.status).toBe(200); const body = await response.json();
    const token = response.headers.get("set-cookie")?.match(/adaptive_practice_session=([^;]+)/)?.[1]; expect(token).toBeTruthy();
    expect(JSON.stringify(body.practice.questions)).not.toContain("correctIndex");
    return { body, token: decodeURIComponent(token!), practiceSetId: body.practice.practiceSetId as string };
  };
  const noAcademicWrites = async () => {
    expect(await db.studentAdaptiveAttempt.count()).toBe(0); expect(await db.studentMasteryProfile.count()).toBe(0); expect(await db.assessmentAttempt.count()).toBe(0); expect(await db.grade.count()).toBe(0);
  };
  it("records the server score and exact served metadata as provisional, ignoring forged body labels", async () => {
    const issued = issue(); const response = await send(issued, [1, 1, 0, 0, 0]); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ score: 0.4, evidenceStatus: "PROVISIONAL_UNBOUND", masteryUpdated: false, persisted: true });
    const receipts = await rows(issued.practiceSetId); expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ userId: "student-A", schoolId: "school-A", details: { receiptVersion: 1, studentId: "profile-A", strandCode: strand, subject: "MATH", grade: 4, servedDifficultyTier: "remedial", provisionalScore: 0.4, evidenceStatus: "PROVISIONAL_UNBOUND" } });
    await noAcademicWrites();
  });
  it("actual scored receipts drive remedial, standard and stretch generation without fabricated mastery", async () => {
    expect((await send(issue(), incorrect)).status).toBe(200);
    const first = await generated(); expect(first.body.practice.difficultyTier).toBe("remedial"); expect((await send(first)).status).toBe(200);
    const second = await generated(); expect(second.body.practice.difficultyTier).toBe("standard"); expect((await send(second)).status).toBe(200);
    const third = await generated(); expect((await send(third)).status).toBe(200);
    const fourth = await generated(); expect(fourth.body.practice.difficultyTier).toBe("stretch");
    expect(h.generate).toHaveBeenCalledTimes(4); await noAcademicWrites();
  });
  it("same answers replay without a cookie or grading secret and do not create duplicate history", async () => {
    const issued = issue(); const first = await (await send(issued)).json(); vi.stubEnv("NEXTAUTH_SECRET", "");
    const response = await send(issued, correct, ""); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ score: first.score, nextTier: first.nextTier, replayed: true, masteryUpdated: false }); expect(await rows(issued.practiceSetId)).toHaveLength(1); await noAcademicWrites();
  });
  it("an altered answer payload cannot reuse the immutable practice receipt", async () => {
    const issued = issue(); await send(issued); const before = await rows(issued.practiceSetId);
    expect((await send(issued, incorrect)).status).toBe(409); expect(await rows(issued.practiceSetId)).toEqual(before);
  });
  it("concurrent identical submits create one durable receipt", async () => {
    const issued = issue(); const responses = await Promise.all([send(issued), send(issued)]); expect(responses.map(response => response.status)).toEqual([200, 200]); expect(await rows(issued.practiceSetId)).toHaveLength(1); await noAcademicWrites();
  });
  it("distinct concurrent practices preserve both outcomes and a versioned second decision", async () => {
    const first = issue(); const second = issue(); expect((await Promise.all([send(first, incorrect), send(second, correct)])).map(response => response.status)).toEqual([200, 200]);
    const receipts = [...await rows(first.practiceSetId), ...await rows(second.practiceSetId)]; expect(receipts).toHaveLength(2);
    const details = receipts.map(row => row.details as Record<string, unknown>); expect(details.map(row => row.sequence).sort()).toEqual([1, 2]); expect(details.find(row => row.sequence === 2)?.nextTier).toBe("standard"); await noAcademicWrites();
  });
  it("audit failure preserves the session for a successful same-intent retry", async () => {
    const issued = issue(); await db.$executeRawUnsafe('CREATE FUNCTION rec10_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = \'student.adaptive.attempt.submitted\' THEN RAISE EXCEPTION \'synthetic receipt refusal\'; END IF; RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec10_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION rec10_refuse_audit()');
    try { expect((await send(issued)).status).toBe(500); expect(await rows(issued.practiceSetId)).toHaveLength(0); await noAcademicWrites(); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec10_audit_failure ON "AuditLog"'); await db.$executeRawUnsafe('DROP FUNCTION rec10_refuse_audit()'); }
    expect((await send(issued)).status).toBe(200); expect(await rows(issued.practiceSetId)).toHaveLength(1);
  });
  it("a foreign learner cannot score another learner's sealed session", async () => {
    const issued = issue(); h.actor = "student-B"; expect((await send(issued)).status).toBe(400); expect(await rows(issued.practiceSetId)).toHaveLength(0);
  });
  it("school reassignment after issuance refuses the old school's practice context", async () => {
    const issued = issue(); await db.user.update({ where: { id: h.actor }, data: { schoolId: "school-B" } });
    try { expect((await send(issued)).status).toBe(403); expect(await rows(issued.practiceSetId)).toHaveLength(0); }
    finally { await db.user.update({ where: { id: h.actor }, data: { schoolId: "school-A" } }); }
  });
  it("a learner without school context cannot persist a receipt", async () => {
    const issued = issue(); await db.user.update({ where: { id: h.actor }, data: { schoolId: null } });
    try { expect((await send(issued)).status).toBe(403); expect(await rows(issued.practiceSetId)).toHaveLength(0); }
    finally { await db.user.update({ where: { id: h.actor }, data: { schoolId: "school-A" } }); }
  });
  it("invalid option indexes refuse without a receipt", async () => {
    const issued = issue(); expect((await send(issued, [99, 1, 1, 1, 1])).status).toBe(400); expect(await rows(issued.practiceSetId)).toHaveLength(0);
  });
  it("an old seal without served metadata cannot invent receipt provenance", async () => {
    const practiceSetId = randomUUID(); const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(secret).digest(), iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({ userId: h.actor, strandCode: strand, practiceSetId, expiresAt: Date.now() + 60000, correctIndices: [1, 1, 1, 1, 1] })), cipher.final()]);
    const issued = { practiceSetId, token: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url") };
    expect((await send(issued)).status).toBe(400); expect(await rows(practiceSetId)).toHaveLength(0);
  });
  it("Grade9 served metadata is retained as practice advice with no official/mastery writes", async () => {
    suffix = "B"; h.actor = "student-B"; strand = `rec10-${counter}-B`; const issued = issue("standard"); expect((await send(issued)).status).toBe(200);
    expect((await rows(issued.practiceSetId))[0]).toMatchObject({ schoolId: "school-B", details: { subject: "SCIENCE", grade: 9, servedDifficultyTier: "standard", evidenceStatus: "PROVISIONAL_UNBOUND" } }); await noAcademicWrites();
  });
  it("unknown practice context still refuses generation without inventing a gap or spending", async () => {
    expect((await generate()).status).toBe(404); expect(h.generate).not.toHaveBeenCalled(); await noAcademicWrites();
  });
});
