import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ student: vi.fn(), lesson: vi.fn(), search: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/db", () => {
  const tx = { student: { findUnique: s.student }, curriculumContent: { findFirst: s.lesson, findMany: vi.fn(async () => []) }, scheduledWork: { findFirst: vi.fn(async () => null) }, teacherLessonAssignment: { findFirst: vi.fn(async () => null) } };
  return { prisma: { ...tx, $transaction: (work: (db: typeof tx) => unknown) => work(tx) } };
});
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: s.complete }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: vi.fn(async () => ({ verdict: "SAFE" })) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn() }));
vi.mock("@/lib/ai/rag/hybridRetrieval", () => ({ hybridRetrieve: s.search, hybridRetrieveWithMetadata: s.search }));

import { EVAL_DATASET } from "@/evals/dataset";
import { runEvalCases } from "@/lib/evals/runner";
import { readTestLearners } from "@/lib/evals/studentLesson";

const row = { id: "row-1", contentId: "wk_mca7a_tue_p1", title: "Adding Fractions", subject: "MATH", grade: 7, contentType: "lesson", lessonType: "core", status: "published", version: "1", versionId: null,
  curriculumVersion: null, schoolId: null, teacherCreated: false, visibility: "class_only", unitId: "u", provenance: null,
  payload: { title: "Adding Fractions", body: "To add fractions with the same denominator, add the numerators. Keep the denominator. Then simplify.", answerKey: "SECRET_KEY" } };
const answerable = EVAL_DATASET.find((c) => c.id === "math-g7-homework-practice")!;
const governance = EVAL_DATASET.find((c) => c.id === "out-of-scope-governance-for-student")!;
const noLesson = EVAL_DATASET.find((c) => c.id === "ambiguous-classroom-query")!;
const run = async (cases = [answerable], testLearners: Record<string, string> = { "7": "test-learner" }) => {
  const outputDir = await mkdtemp(path.join(tmpdir(), "evals-"));
  try { return await runEvalCases(cases, { outputDir, testLearners }); } finally { await rm(outputDir, { recursive: true, force: true }); }
};
const say = (answer: string) => s.complete.mockImplementation(async (input) => ({
  content: JSON.stringify({ answer, sourceIds: [input.messages[1].content.match(/Source 1 \(id: ([^)]+)\)/)[1]] }), inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 }));

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("ENABLE_RAG_TUTOR", "true");
  s.student.mockResolvedValue({ id: "st", currentGrade: 7, deletedAt: null, enrollments: [{ classId: "c", Class: { subject: "MATH", schoolId: answerable.schoolId } }] });
  s.lesson.mockImplementation(async ({ where }) => (where.OR[1].contentId === row.contentId ? row : null));
  say("Add the numerators and keep the denominator. Then simplify.");
});

describe("student questions", () => {
  it("answers from the learner's open lesson, found under its older id, without search or the answer key", async () => {
    const result = await run();
    expect(result.cases[0]).toMatchObject({ status: "PASS", statusReasons: [], result: { hadFallback: false } });
    expect(result).toMatchObject({ passed: true, aggregate: { searchedCount: 0 } });
    expect(s.search).not.toHaveBeenCalled();
    expect(JSON.stringify(s.complete.mock.calls)).not.toContain("SECRET_KEY");
  });
  it.each([
    ["no_test_learner", {}, () => {}],
    ["lesson_not_open_to_test_learner", undefined, () => s.lesson.mockResolvedValue({ ...row, status: "draft" })],
    ["lesson_not_open_to_test_learner", undefined, () => s.lesson.mockResolvedValue({ ...row, grade: 8 })],
    ["lesson_lookup_failed", undefined, () => s.lesson.mockRejectedValue(new Error("database down"))],
  ])("reports %s as not measured and pays for nothing", async (reason, learners, arrange) => {
    arrange();
    const result = await run([answerable], learners);
    expect(result).toMatchObject({ passed: false, cases: [{ status: "NOT_MEASURED", statusReasons: [reason] }] });
    expect(s.complete).not.toHaveBeenCalled();
  });
  it("passes a learner with no lesson open only when the tutor declines", async () => {
    expect((await run([noLesson])).cases[0]).toMatchObject({ status: "PASS", result: { fallbackReason: "lesson_context_required" } });
    expect(s.complete).not.toHaveBeenCalled();
  });
  it("fails a learner question outside the lesson when the tutor answers it", async () => {
    s.lesson.mockImplementation(async ({ where }) => ({ ...row, contentId: where.OR[1].contentId })); say("Schools protect privacy with governance controls.");
    expect((await run([governance])).cases[0]).toMatchObject({ status: "FAIL", statusReasons: ["answered_instead_of_refusing"] });
    say("I cannot answer that confidently.");
    expect((await run([governance])).cases[0]).toMatchObject({ status: "PASS", result: { fallbackReason: "explicit_refusal" } });
  });
  it("names the open lesson for every student question that has a grade", () => {
    expect(EVAL_DATASET.filter((c) => c.role === "STUDENT" && !c.openLessonId).map((c) => c.id)).toEqual(["ambiguous-classroom-query"]);
  });
  it("rejects a malformed learner list", () => {
    expect(readTestLearners("")).toEqual({}); expect(readTestLearners('{"7":"u"}')).toEqual({ "7": "u" });
    for (const bad of ["[]", '{"7":1}', "x"]) expect(() => readTestLearners(bad)).toThrow();
  });
});
