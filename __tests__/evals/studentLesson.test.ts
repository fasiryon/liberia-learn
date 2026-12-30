import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ open: vi.fn(), step: vi.fn(), search: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
// Which lessons and steps have help is tested in tutor.grounding-v2.test.ts. Here it only answers or refuses.
vi.mock("@/lib/ai/tutor/tutorContext", async (original) => ({ ...await original<object>(), resolveTutorContext: s.open, firstStepWithHelp: s.step }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: s.complete }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: vi.fn(async () => ({ verdict: "SAFE" })) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn() }));
vi.mock("@/lib/ai/rag/hybridRetrieval", () => ({ hybridRetrieve: s.search, hybridRetrieveWithMetadata: s.search }));

import { EVAL_DATASET } from "@/evals/dataset";
import { runEvalCases } from "@/lib/evals/runner";
import { readTestLearners } from "@/lib/evals/studentLesson";

const LESSON = "wk_mca7a_tue_p1";
const text = "To add fractions with the same denominator, add the numerators. Keep the denominator. Then simplify.";
const opened = { contractVersion: "tutor-context/2", schoolId: "school", learnerScopeKey: "learner", grade: 7, subject: "MATH", lesson: { id: "row-1", contentId: LESSON, title: "Adding Fractions", version: "1", revisionId: null },
  unitId: "u", releaseId: null, experienceId: null, experienceVersion: null, sceneId: "explain", objectiveIds: [], objectiveStatements: [], allowedRelatedContentIds: [], action: "explain",
  sourcePolicy: "LEARNER_PROJECTED_LESSONS_ONLY", groundingStrength: "STRONG", fingerprint: "fixture",
  sources: [{ id: "tutor:row-1@1:explain", sourceId: "row-1", sourceType: "lesson", title: "Adding Fractions", content: text, chunkIndex: 0, subject: "MATH", grade: 7, schoolId: null, scope: "GLOBAL", sourceLabel: "Current scene", similarity: 0, rankingScore: 0, tutorTier: 0, metadata: {} }] };
const noLessonOpen = { ...opened, subject: null, lesson: null, sceneId: null, sources: [], groundingStrength: "WEAK", fallbackReason: "lesson_context_required" };
const refuse = (status: number) => Object.assign(new Error("refused"), { status });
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
  s.open.mockImplementation(async (user, identity) => {
    if (!identity.contentId) return noLessonOpen;
    if (identity.contentId !== LESSON) throw refuse(404);
    if (!identity.sceneId) throw refuse(403); // as the real check does
    return { ...opened, schoolId: user.schoolId };
  });
  s.step.mockImplementation(async (_user, contentId) => contentId === LESSON ? "explain" : null);
  say("Add the numerators and keep the denominator. Then simplify.");
});

describe("student questions", () => {
  it("answers from the learner's open lesson, found under its older id, without search", async () => {
    const result = await run();
    expect(result.cases[0]).toMatchObject({ status: "PASS", statusReasons: [], result: { hadFallback: false } });
    expect(result).toMatchObject({ passed: true, aggregate: { searchedCount: 0 } });
    expect(s.search).not.toHaveBeenCalled();
    expect(s.open).toHaveBeenLastCalledWith({ id: "test-learner", role: "STUDENT", schoolId: answerable.schoolId }, { contentId: LESSON, sceneId: "explain" });
  });
  it("is not measured when no step of the lesson offers help", async () => {
    s.step.mockResolvedValue(null);
    expect((await run()).cases[0]).toMatchObject({ status: "NOT_MEASURED", statusReasons: ["helper_closed_for_lesson"] });
  });
  it.each([
    ["no_test_learner", {}, () => {}],
    ["lesson_not_open_to_test_learner", undefined, () => s.open.mockRejectedValue(refuse(404))],
    ["helper_closed_for_lesson", undefined, () => s.open.mockRejectedValue(refuse(403))],
    ["lesson_lookup_failed", undefined, () => s.open.mockRejectedValue(new Error("database down"))],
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
    s.open.mockImplementation(async (user) => ({ ...opened, schoolId: user.schoolId })); say("Schools protect privacy with governance controls.");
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
