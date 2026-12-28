import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ask: vi.fn(), log: vi.fn(), escalate: vi.fn(),
  db: {
    agent: { findFirst: vi.fn(async () => ({ id: "agent-1" })), create: vi.fn(), update: vi.fn() }, agentTask: { create: vi.fn(async () => ({ id: "task-1" })), update: vi.fn() },
    agentMetric: { create: vi.fn() }, systemEvent: { create: vi.fn() },
    homeworkSubmission: { findUnique: vi.fn(), update: vi.fn() }, homework: { findUnique: vi.fn(), update: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ prisma: h.db }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: h.ask }));
vi.mock("@/lib/ai/router", () => ({ routedCompletion: h.ask }));
vi.mock("@/lib/ai/interactionLog", async (original) => ({ ...await original<object>(), logAIInteraction: h.log }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: async () => ({ verdict: "SAFE" }) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: h.escalate }));
vi.mock("@/lib/academic-records/demo/legacyGuard", () => ({ assertLegacyRecordWriteAllowed: async () => undefined }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...await original<object>(), isCurriculumOptimizationAiEnabled: () => true }));

import { optimizeCurriculumSignals } from "@/lib/ai/curriculum/curriculumOptimizer";
import { HomeworkGrader } from "@/lib/ai/homework-grader";
import { normalizeAiFeature } from "@/lib/ai/interactionLog";
import { computeRecommendations } from "@/lib/ai/interventions/recommendationEngine";
import { analyzeLabSession } from "@/lib/ai/lab/labAnalyzer";
import { generateHomeworkRubric } from "@/lib/ai/rubric-generator";
import { explainLabState } from "@/lib/labs/ai/explainLabState";
import { planLabAction } from "@/lib/labs/ai/planLabAction";
import { labRegistry } from "@/lib/labs/registry";

/** What routedCompletion answers when the limit is reached. Its text is a note for the program. */
const STOPPED = { content: JSON.stringify({ hadFallback: true, fallbackReason: "daily_cap_reached" }), budgetBlocked: true, model: "budget_guard", tier: "smart", inputTokens: 0, outputTokens: 0, estimatedCostUSD: 0 };
const usage = () => h.ask.mock.calls.map(([call]) => call.aiUsage);
const lab = { title: "Plant growth", subject: "SCIENCE", gradeLevel: 7 };
const labId = "gravity-explorer";

beforeEach(() => {
  vi.clearAllMocks(); h.ask.mockResolvedValue(STOPPED);
  process.env.AI_INTERVENTIONS_AI_ENHANCED = "true";
  h.db.homeworkSubmission.findUnique.mockResolvedValue({ id: "sub-1", answers: ["4"], Homework: { title: "Sums", questions: [{ text: "2 + 2" }] }, Student: { user: { id: "pupil-1", schoolId: "school-1" } } });
  h.db.homework.findUnique.mockResolvedValue({ id: "hw-1", title: "Sums", questions: [], Class: { schoolId: "school-1" } });
  (labRegistry as Record<string, unknown>)[labId] = { id: labId, title: "Test lab", subject: "Physics", gradeBand: "Grades 7-9", tier: 1, curriculumStandards: ["s"], allowedActions: ["PLAY"], initialState: {}, validateAction: () => ({ ok: true }), applyAction: (state: unknown) => state };
});

describe("when the AI limit is reached", () => {
  it("homework: the teacher is told plainly, and no mark is saved", async () => {
    await expect(HomeworkGrader.gradeSubmission("sub-1")).rejects.toMatchObject({ status: 503, message: expect.stringContaining("You can still mark this work yourself") });
    expect(h.db.homeworkSubmission.update).not.toHaveBeenCalled();
    expect(usage()).toEqual([expect.objectContaining({ feature: "grading", schoolId: "school-1", studentId: "pupil-1" })]);
  });
  it("rubric: the saved rubric is not replaced by an empty one", async () => {
    await expect(generateHomeworkRubric("hw-1")).rejects.toThrow("ai_limit_reached");
    expect(h.db.homework.update).not.toHaveBeenCalled();
    expect(usage()).toEqual([expect.objectContaining({ feature: "grading", schoolId: "school-1" })]);
  });
  it("lab report: it can still be handed in, with no score and no false safety alarm", async () => {
    const result = await analyzeLabSession({ lab, observations: {}, conclusions: "It grew.", gradeLevel: 7, schoolId: "school-1", studentId: "pupil-1" });
    expect(result).toMatchObject({ status: "WITHHELD", withheldReason: "AI_LIMIT", suggestedScore: null, scoreProvenance: null, teacherNote: expect.stringContaining("AI limit") });
    expect(h.escalate).not.toHaveBeenCalled();
    expect(usage()).toEqual([expect.objectContaining({ feature: "labs", schoolId: "school-1", studentId: "pupil-1" })]);
  });
  it("lab explanation: the pupil sees plain words, never the program's note", async () => {
    const words = await explainLabState({ labId, previousState: {}, nextState: {}, userId: "pupil-1", schoolId: "school-1" });
    expect(words).toContain("The lab state changed."); expect(words).not.toContain("hadFallback");
    expect(usage()).toEqual([expect.objectContaining({ feature: "labs", schoolId: "school-1", userId: "pupil-1" })]); expect(h.log).not.toHaveBeenCalled();
  });
  it("lab helper: it stops after one try and says that the controls still work", async () => {
    const plan = await planLabAction({ labId, currentState: {}, studentRequest: "start", userId: "pupil-1", schoolId: "school-1" });
    expect(plan).toMatchObject({ rejected: true, reason: "ai_limit_reached", userFacingMessage: expect.stringContaining("still use the lab controls") });
    expect(h.ask).toHaveBeenCalledTimes(1); expect(h.log).not.toHaveBeenCalled();
  });
  it("school advice: the worked-out advice is still given", async () => {
    const result = await computeRecommendations({ tenantId: "school-1", schoolId: "school-1", currentMetrics: { avgMasteryScore: 0.3, trainingAdoptionRate: 0.1, evidenceSubmissionRate: 0.5 } as never, trends: { period: "monthly", masteryTrend: [], evidenceVelocityTrend: [] } as never });
    expect(result.recommendedActions.length).toBeGreaterThan(0);
    expect(usage()).toEqual([expect.objectContaining({ feature: "teacherAssist", schoolId: "school-1" })]);
  });
  it("curriculum advice: it says that the AI part is missing", async () => {
    const result = await optimizeCurriculumSignals({ rows: [], weakByGradeBand: {}, summary: {} } as never);
    expect(result.aiSummary?.hadFallback).toBe(true); expect(result.recommendedEmphasisChanges.length).toBeGreaterThan(0);
    expect(usage()).toEqual([expect.objectContaining({ feature: "curriculum" })]);
  });
});

it("a lab helper call that fails is not recorded a second time", async () => {
  h.ask.mockResolvedValue({ ...STOPPED, budgetBlocked: undefined, content: "not json" });
  expect(await planLabAction({ labId, currentState: {}, studentRequest: "start" })).toMatchObject({ rejected: true, reason: "invalid_planner_json" });
  expect(usage()).toHaveLength(2); expect(h.log).not.toHaveBeenCalled();
});

it("spending on labs counts towards the labs limit", () => { expect(normalizeAiFeature("labs")).toBe("labs"); });

it("every AI text call in the app names the limit that it counts towards", () => {
  const files = execFileSync("git", ["grep", "-lE", "routedCompletion\\(", "--", "app", "lib"], { encoding: "utf8" }).split("\n").filter((file) => /\.tsx?$/.test(file) && !/(^|\/)routedCompletion\.ts$/.test(file));
  expect(files.length).toBeGreaterThan(15);
  const missing = files.flatMap((file) => {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    return [...text.matchAll(/\broutedCompletion\(/g)].filter(({ index }) => {
      let depth = 0, end = index!; do { if (text[end] === "(") depth++; if (text[end] === ")") depth--; end++; } while ((depth > 0 || !text.slice(index!, end).includes("(")) && end < text.length);
      return !text.slice(index!, end).includes("aiUsage");
    }).map(() => file);
  });
  expect(missing).toEqual([]);
});
