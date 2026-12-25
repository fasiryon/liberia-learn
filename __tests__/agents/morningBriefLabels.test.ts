import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  class: { findMany: vi.fn() },
  assignmentSubmission: { count: vi.fn() },
  teacherMorningBrief: { findUnique: vi.fn(), upsert: vi.fn() },
}));
const provider = vi.hoisted(() => vi.fn());
const rollup = vi.hoisted(() => vi.fn());

// Only the edges are stood in for. The sweep, the agent loop, moderation and both tools are the real ones.
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: provider }));
vi.mock("@/lib/teacher/classDifferentiation", () => ({ buildClassDifferentiationRollup: rollup }));
vi.mock("@/lib/agents/invocationLog", () => ({ persistInvocation: vi.fn(async () => ({ id: "inv-1" })) }));
vi.mock("@/lib/agents/costAccounting", () => ({ recordSpend: vi.fn() }));
vi.mock("@/lib/agents/costEnforcement", () => ({ checkCostCaps: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/agents/control", () => ({ resolveAgentEnabled: vi.fn(async () => true) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn(async () => ({ id: "esc-1" })) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));

import "@/lib/agents/bootstrap";
import { runMorningBriefSweep } from "@/lib/agents/morningBrief/sweep";

const SECRETS = /secret|musa|kollie|finda|pewu|boima|saye/i;
const say = (content: object) => ({ content: JSON.stringify(content), inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 });
type Sent = { aiUsage: { requestType: string }; messages: { role: string; content: string }[] };
/** Everything in the call except aiUsage, which routedCompletion keeps for our own budget and usage log. */
const sentToProvider = () => JSON.stringify(provider.mock.calls.map(([{ aiUsage: _ours, ...sent }]) => sent));

describe("the morning brief", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.class.findMany.mockImplementation(async ({ distinct }: { distinct?: string[] }) => distinct ? [{ teacherId: "t-secret" }] : [{ id: "class-secret", name: "Class 1", _count: { enrollments: 40 } }]);
    db.user.findUnique.mockResolvedValue({ name: "Musa Kollie", schoolId: "school-secret" });
    db.assignmentSubmission.count.mockResolvedValue(3);
    db.teacherMorningBrief.findUnique.mockResolvedValue(null);
    db.teacherMorningBrief.upsert.mockResolvedValue({ id: "brief-1" });
    rollup.mockResolvedValue({ groups: [{ type: "CRITICAL", students: [
      { name: "Finda Pewu", hero: { type: "CRITICAL", label: "Mastery gap", reason: "Finda Pewu's Mathematics mastery is 31%." }, certificateProximity: null },
      { name: "Boima Saye", hero: null, certificateProximity: { subject: "Science", completionPct: 90, remainingLessons: 2 } },
    ] }] });
    let step = 0;
    provider.mockImplementation(async ({ aiUsage, messages }: Sent) => {
      if (aiUsage.requestType.startsWith("agent_moderation")) return say({ verdict: "SAFE" });
      if (aiUsage.requestType === "agent_detect_language") return say({ lang: "en" });
      const teacherUserId = messages.map((one) => one.content).join("\n").match(/teacherUserId: (.+)/)![1];
      if (++step === 1) return say({ action: "tool", tool: "morningbrief.getTeacherSignals", args: { teacherUserId } });
      if (step > 2) return say({ action: "final", response: "The brief was saved." });
      // The model copies back exactly what it was shown.
      const shown = JSON.parse(messages.at(-1)!.content.replace(/^Tool "[^"]+" returned: /, ""));
      return say({ action: "tool", tool: "morningbrief.saveBrief", args: { teacherUserId, briefDate: "2026-12-07", dataSnapshot: shown,
        briefText: `${shown.interventionsNeeded[0].studentName} in ${shown.classes[0].className} is at 31%. ${shown.certificateUnlocksClose[0].studentName} is close in Science.` } });
    });
  });

  it("reaches the provider with labels only, and is saved with real names and ids", async () => {
    const result = await runMorningBriefSweep(new Date("2026-12-07T05:00:00Z"));
    expect(result.items).toEqual([{ teacherUserId: "t-secret", outcome: "generated", invocationId: "inv-1" }]);
    expect(sentToProvider()).not.toMatch(SECRETS);
    expect(sentToProvider()).toContain("Student 1's Mathematics mastery is 31%.");

    const saved = db.teacherMorningBrief.upsert.mock.calls[0][0].create;
    expect(saved).toMatchObject({ teacherUserId: "t-secret", schoolId: "school-secret", briefText: "Finda Pewu in Class 1 is at 31%. Boima Saye is close in Science." });
    expect(saved.dataSnapshot).toMatchObject({
      teacherUserId: "t-secret", teacherName: "Musa Kollie", schoolId: "school-secret",
      classes: [{ classId: "class-secret", className: "Class 1", studentCount: 40 }],
      interventionsNeeded: [{ studentName: "Finda Pewu", reason: "Finda Pewu's Mathematics mastery is 31%." }],
      certificateUnlocksClose: [{ studentName: "Boima Saye", subject: "Science" }],
    });
  });
});
