import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ask: vi.fn(), escalate: vi.fn(), sum: vi.fn(), note: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { aiInteractionLog: { aggregate: h.sum } } }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: h.ask }));
vi.mock("@/lib/ai/router", () => ({ routedCompletion: h.ask }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: h.escalate }));
vi.mock("@/lib/logger", () => ({ logger: { info: h.note, warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { moderateText } from "@/lib/agents/moderation";
import { detectLanguage } from "@/lib/agents/translation";
import { checkBudget } from "@/lib/ai/budgetGuard";
import { gradeHomework } from "@/lib/ai/homeworkGrader";
import { analyzeLabSession } from "@/lib/ai/lab/labAnalyzer";
import { gradeAILiteracy } from "@/lib/grading/gradeAILiteracy";
import { gradeEssay } from "@/lib/grading/gradeEssay";
import { explainLabState } from "@/lib/labs/ai/explainLabState";
import { planLabAction } from "@/lib/labs/ai/planLabAction";

const reply = (content: unknown) => ({ content: typeof content === "string" ? content : JSON.stringify(content), model: "m", tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0.001 });
const STOPPED = { ...reply({ hadFallback: true, fallbackReason: "monthly_cap_reached" }), model: "budget_guard", budgetBlocked: true };
const isCheck = (call: { aiUsage?: { route?: string } }) => call.aiUsage?.route === "agent/moderation";
/** Answers each safety check and each other call in turn. The last answer repeats. */
const answers = (checks: unknown[], others: unknown[]) => { const next = (list: unknown[]) => (list.length > 1 ? list.shift() : list[0]); h.ask.mockImplementation(async (call) => next(isCheck(call) ? checks : others)); };
const SAFE = reply({ verdict: "SAFE" }), UNSAFE = reply({ verdict: "UNSAFE", reason: "violence" });
const analysis = reply({ suggestedScore: 80, observationFeedback: "Clear observations.", conclusionFeedback: "Clear conclusion.", whatWentWell: ["Neat work"], areasToImprove: ["Add a graph"], connectionToStandard: "Matches plant growth.", teacherNote: "Please check the units." });
const runLab = () => analyzeLabSession({ lab: { title: "Plants", subject: "SCIENCE", gradeLevel: 7 } as never, observations: {}, conclusions: "It grew.", gradeLevel: 7 });
const essay = () => gradeEssay({ essayText: "word ".repeat(120), grade: 7, subject: "ENGLISH", prompt: "Write." });
const alert = () => h.escalate.mock.calls[0][0];

beforeEach(() => { vi.clearAllMocks(); });

describe("the limit of the safety check", () => {
  it("has its own count, so other work cannot use it up", async () => {
    answers([SAFE], []); await moderateText("hello", "input", { audience: "minor" });
    expect(h.ask.mock.calls[0][0].aiUsage.feature).toBe("safety");
  });
  it("has a real daily limit", async () => {
    h.sum.mockResolvedValue({ _sum: { estimatedCostUSD: 99 } });
    expect(await checkBudget("safety")).toMatchObject({ allowed: false, dailyCap: 25 });
    h.sum.mockResolvedValue({ _sum: { estimatedCostUSD: 1 } });
    expect((await checkBudget("safety")).allowed).toBe(true);
  });
  it("is counted per school, and still counts towards the monthly limit of the platform", async () => {
    h.sum.mockResolvedValue({ _sum: { estimatedCostUSD: 1 } }); await checkBudget("safety", "school-1");
    const [day, month] = h.sum.mock.calls.map(([query]) => query.where);
    expect(day).toMatchObject({ feature: "safety", schoolId: "school-1" }); expect(Object.keys(month)).toEqual(["timestamp"]);
    h.sum.mockImplementation(async ({ where }) => ({ _sum: { estimatedCostUSD: where.feature ? 0 : 100 } }));
    expect(await checkBudget("safety", "school-1")).toMatchObject({ allowed: false, fallbackReason: "monthly_cap_reached" });
  });
  it("every pupil feature that knows the school passes it to the check", async () => {
    answers([SAFE], [analysis]);
    await analyzeLabSession({ lab: { title: "Plants", subject: "SCIENCE", gradeLevel: 7 } as never, observations: {}, conclusions: "It grew.", gradeLevel: 7, schoolId: "s1" });
    await gradeHomework({ content: "4" }, { title: "Sums", description: null }, "s1");
    await gradeEssay({ essayText: "word ".repeat(120), grade: 7, subject: "ENGLISH", prompt: "Write.", schoolId: "s1" });
    await planLabAction({ labId: "gravity-explorer", currentState: {}, studentRequest: "start", schoolId: "s1" });
    await explainLabState({ labId: "gravity-explorer", previousState: {}, nextState: {}, schoolId: "s1" });
    expect(h.ask.mock.calls.length).toBeGreaterThan(10); expect(new Set(h.ask.mock.calls.map(([call]) => call.aiUsage.schoolId))).toEqual(new Set(["s1"]));
  });
  it("no call hides a feature name from the type checker, so none is switched off by surprise", () => {
    const listed = ["tutor", "teacherAssist", "grading", "curriculum", "labs", "safety"];
    const files = execFileSync("git", ["grep", "-lE", "routedCompletion|checkBudget|logAIInteraction|recordAiUsage|logAssetGenerationTelemetry|aiUsage", "--", "app", "lib", "scripts"], { encoding: "utf8" }).split("\n").filter((file) => /\.tsx?$/.test(file));
    const text = files.map((file) => readFileSync(file, "utf8")).join("\n"), names = [...text.matchAll(/\bfeature:\s*"([^"]+)"/g)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(40); expect(names.filter((name) => !listed.includes(name))).toEqual([]);
    expect(text).not.toMatch(/\bfeature:[^,\n]*\bas (never|any|unknown)\b/);
  });
  it("a feature that is not in the list may spend nothing", async () => {
    h.sum.mockResolvedValue({ _sum: { estimatedCostUSD: 0 } });
    expect(await checkBudget("agent_platform" as never)).toMatchObject({ allowed: false, dailyCap: 0 });
  });
});

describe("when the limit stops the safety check", () => {
  beforeEach(() => answers([STOPPED], [analysis]));

  it("the text is never called safe", async () => {
    expect(await moderateText("x", "input", { audience: "minor" })).toMatchObject({ verdict: "UNSAFE", limitReached: true });
    expect(await moderateText("x", "output")).toMatchObject({ verdict: "UNCERTAIN", limitReached: true });
  });
  it.each([["lab report", runLab], ["essay", essay], ["homework", () => gradeHomework({ content: "4" }, { title: "Sums", description: null })],
    ["lab helper", () => planLabAction({ labId: "gravity-explorer", currentState: {}, studentRequest: "start" })],
    ["AI literacy", () => gradeAILiteracy({ exerciseType: "prompt_engineering", grade: 7, scenario: "s", studentResponse: "word ".repeat(120), rubric: { criteria: [{ key: "a", label: "A", description: "d", weight: 1 }] } } as never)],
  ])("%s: nothing unchecked goes to the AI, and staff are not told that the pupil wrote something unsafe", async (_name, run) => {
    await run();
    expect(h.ask.mock.calls.filter(([call]) => !isCheck(call))).toHaveLength(0);
    expect(alert()).toMatchObject({ priority: "MEDIUM", reason: expect.stringContaining("This is not a safety finding") });
    expect(alert().reason).not.toMatch(/unsafe/i);
  });
  it("the lab report and homework say that the limit was reached", async () => {
    expect(await runLab()).toMatchObject({ status: "WITHHELD", withheldReason: "AI_LIMIT" });
    expect(await gradeHomework({ content: "4" }, { title: "Sums", description: null })).toMatchObject({ grade: null, rationale: expect.stringContaining("AI limit") });
  });
});

describe("a true finding is still reported as one", () => {
  it("in what a pupil wrote", async () => {
    answers([UNSAFE], [analysis]); expect(await runLab()).toMatchObject({ withheldReason: "INPUT_MODERATION" });
    expect(alert()).toMatchObject({ priority: "HIGH", reason: expect.stringContaining("flagged unsafe") });
  });
  it("when the limit then stops the second try", async () => {
    answers([SAFE, UNSAFE], [analysis, STOPPED]); expect(await runLab()).toMatchObject({ withheldReason: "OUTPUT_MODERATION" });
    expect(alert()).toMatchObject({ priority: "HIGH", reason: expect.stringContaining("flagged unsafe twice") });
  });
  it("when the limit then stops the second check", async () => {
    answers([SAFE, UNSAFE, STOPPED], [analysis]); expect(await runLab()).toMatchObject({ withheldReason: "OUTPUT_MODERATION" });
    expect(alert().priority).toBe("HIGH");
  });
});

it("an answer that could not be checked is not shown to the pupil, and no second paid try is made", async () => {
  answers([SAFE, STOPPED], [analysis]); expect(await runLab()).toMatchObject({ status: "WITHHELD", withheldReason: "AI_LIMIT", suggestedScore: null });
  expect(h.ask.mock.calls.filter(([call]) => !isCheck(call))).toHaveLength(1);
  answers([STOPPED], [reply("The ball falls.")]);
  expect(await explainLabState({ labId: "gravity-explorer", previousState: {}, nextState: {} })).not.toContain("The ball falls");
});

it("a language guess that the limit stopped is not remembered", async () => {
  const text = "Bonjour, comment allez-vous ce matin?"; answers([], [STOPPED, reply({ lang: "fr" })]);
  expect(await detectLanguage(text)).toBe("en"); expect(await detectLanguage(text)).toBe("fr");
});

it("an essay that the limit left unread gets no praise", async () => {
  answers([SAFE], [STOPPED]); const result = await essay();
  expect(result).toMatchObject({ feedback: expect.stringContaining("Your teacher will review") });
});

it("the reason why a paid lab plan was not used is kept", async () => {
  answers([SAFE], [reply("not json")]); await planLabAction({ labId: "gravity-explorer", currentState: {}, studentRequest: "start" });
  expect(h.note).toHaveBeenCalledWith("[LAB_PLANNER] plan not used", { labId: "gravity-explorer", reason: "invalid_planner_json" });
});
