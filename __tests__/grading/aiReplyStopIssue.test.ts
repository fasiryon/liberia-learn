/** An AI failure must not reach a student as praise from a marked essay. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const routed = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/router", () => ({ routedCompletion: routed }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: vi.fn().mockResolvedValue({ verdict: "SAFE", categories: [] }) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn() }));
import { gradeEssay } from "@/lib/grading/gradeEssay";
import { gradeAILiteracy } from "@/lib/grading/gradeAILiteracy";

const text = "Rivers in Liberia carry water to farms and towns every day. ".repeat(12);
beforeEach(() => { routed.mockReset(); });
describe.each(["truncated", "empty", "refused", "unavailable"])("reply %s", stopIssue => {
  it("sends the essay and the AI literacy answer to the teacher", async () => {
    routed.mockResolvedValue({ content: "", stopIssue, model: "m", tier: "fast", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 });
    const essay = await gradeEssay({ essayText: text, grade: 7, subject: "ENGLISH", prompt: "Describe a river." } as Parameters<typeof gradeEssay>[0]);
    const literacy = await gradeAILiteracy({ studentResponse: text, grade: 7, exerciseType: "prompt_engineering", scenario: "Write a prompt.", rubric: { criteria: [{ key: "clarity", label: "Clarity", weight: 1, description: "Clear" }] } } as unknown as Parameters<typeof gradeAILiteracy>[0]);
    for (const result of [essay, literacy]) expect(JSON.stringify(result)).toMatch(/teacher will review/i);
    expect(JSON.stringify([essay, literacy])).not.toMatch(/Well done|Good effort|thoughtful response/);
  });
});
