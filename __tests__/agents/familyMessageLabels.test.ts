import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  guardianConversation: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  student: { findUnique: vi.fn(), findMany: vi.fn() },
  studentGuardian: { findMany: vi.fn(), findUnique: vi.fn() },
  enrollment: { findMany: vi.fn(), findFirst: vi.fn() },
  guardianMessage: { create: vi.fn() },
}));
const provider = vi.hoisted(() => vi.fn());
const sendSms = vi.hoisted(() => vi.fn());
const persist = vi.hoisted(() => vi.fn());

// Only the edges are stood in for. The agent loop, moderation, translation, tools and access check are the real ones.
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: provider }));
vi.mock("@/lib/sms", async (original) => ({ ...(await original<object>()), sendTwoWaySMS: sendSms }));
vi.mock("@/lib/agents/invocationLog", () => ({ persistInvocation: persist }));
vi.mock("@/lib/agents/costAccounting", () => ({ recordSpend: vi.fn() }));
vi.mock("@/lib/agents/costEnforcement", () => ({ checkCostCaps: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/agents/control", () => ({ resolveAgentEnabled: vi.fn(async () => true) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn(async () => ({ id: "esc-1" })) }));
vi.mock("@/lib/agents/sms/smsCost", () => ({ checkSmsCostCap: vi.fn(async () => ({ allowed: true })), countSmsSegments: () => 1, recordSmsSpend: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/alert-prefs", () => ({ getTeacherAlertPref: vi.fn(async () => ({ alertGuardianMessage: false })) }));

import "@/lib/agents/bootstrap";
import { handleGuardianInbound } from "@/lib/agents/sms/guardianInbound";
import { labelsFor, studentPeople } from "@/lib/agents/people";

const FINDA = { id: "st-secret-1", humanReadableStudentId: "K7M2PQ", user: { name: "Finda Marie Pewu" } };
const BOIMA = { id: "st-secret-2", humanReadableStudentId: "R4T8WX", user: { name: "Boima Pewu" } };
const SECRETS = /finda|marie|pewu|boima|secret|k7m2pq|r4t8wx|kollie|example\.org/i;

const say = (content: object) => ({ content: JSON.stringify(content), inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 });
/** The provider: moderation passes, the language is as given, and the agent takes the turns listed. */
function providerAnswers(turns: object[], lang = "en") {
  const left = [...turns];
  provider.mockImplementation(async ({ aiUsage, messages }: { aiUsage: { requestType: string }; messages: { content: string }[] }) => {
    if (aiUsage.requestType.startsWith("agent_moderation")) return say({ verdict: "SAFE" });
    if (aiUsage.requestType === "agent_detect_language") return say({ lang });
    if (aiUsage.requestType.startsWith("agent_translate")) return say({ text: messages[1].content });
    return say(left.shift() ?? { action: "final", response: "nothing left" });
  });
}
/** Everything in the call except aiUsage, which routedCompletion keeps for our own budget and usage log. */
const sentToProvider = () => JSON.stringify(provider.mock.calls.map(([{ aiUsage: _ours, ...sent }]) => sent));
const conversation = (more: object = {}) => ({ id: "c1", guardianPhone: "+231770000111", guardianId: "g-secret", verifiedAt: null, state: { messages: [] }, expiresAt: new Date(Date.now() + 60_000), ...more });

describe("a family message", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendSms.mockResolvedValue({ ok: true });
    persist.mockResolvedValue({ id: "inv-1" });
    db.guardianConversation.update.mockResolvedValue({});
    db.guardianConversation.findUnique.mockResolvedValue(conversation());
    db.studentGuardian.findMany.mockResolvedValue([{ student: FINDA }, { student: BOIMA }]);
    db.studentGuardian.findUnique.mockResolvedValue({ id: "link" });
    db.student.findMany.mockResolvedValue([FINDA]);
  });

  it("reaches the provider with labels only, and the family reads real names", async () => {
    db.enrollment.findMany.mockResolvedValue([{ Class: { subject: "MATH", teacherId: "t-secret", Teacher: { name: "Musa Kollie", email: "musa@example.org" } } }]);
    providerAnswers([
      { action: "tool", tool: "guardian.getTeacherContact", args: { studentId: "Student 1" } },
      { action: "final", response: "Student 1's teacher is Teacher 1, Email 1. Greetings to the Surname 2 family." },
    ]);
    const result = await handleGuardianInbound({ from: "+231770000111", text: "who teaches FINDA MARIE PEWU? code k7m2pq. boima is fine." });

    expect(sentToProvider()).not.toMatch(SECRETS);
    expect(sentToProvider()).toContain("who teaches Student 1? code Student 1. Student 2 is fine.");
    expect(db.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ studentId: "st-secret-1" }) }));
    expect(result.response).toBe("Finda's teacher is Musa Kollie, musa@example.org. Greetings to the Pewu family.");
    expect(sendSms).toHaveBeenCalledWith("+231770000111", result.response);
  });

  it("is written to the teacher with real names, for the right child", async () => {
    db.enrollment.findFirst.mockResolvedValue({ Class: { schoolId: "s1", teacherId: "t1" } });
    db.guardianMessage.create.mockResolvedValue({ id: "m1" });
    providerAnswers([
      { action: "tool", tool: "guardian.flagForTeacher", args: { studentId: "Student 2", message: "Student 2 is sick today." } },
      { action: "final", response: "I told the teacher that Student 2 is sick." },
    ]);
    await handleGuardianInbound({ from: "+231770000111", text: "Tell the teacher Boima is sick" });
    expect(db.guardianMessage.create.mock.calls[0][0].data).toMatchObject({ studentId: "st-secret-2", body: "Boima is sick today." });
    expect(sentToProvider()).not.toMatch(SECRETS);
  });

  it("still checks that the child is theirs, and the refusal names nobody", async () => {
    db.studentGuardian.findUnique.mockResolvedValue(null);
    providerAnswers([{ action: "tool", tool: "guardian.getUpcomingWork", args: { studentId: "Student 1" } }, { action: "final", response: "I cannot see that." }]);
    await handleGuardianInbound({ from: "+231770000111", text: "Homework?" });
    expect(db.studentGuardian.findUnique).toHaveBeenCalledWith({ where: { studentId_guardianId: { studentId: "st-secret-1", guardianId: "g-secret" } } });
    expect(db.enrollment.findMany).not.toHaveBeenCalled();
    expect(sentToProvider()).toContain("not a verified guardian");
    expect(sentToProvider()).not.toMatch(SECRETS);
  });

  it("is translated with labels, and names go in after the last translation", async () => {
    providerAnswers([{ action: "final", response: "Student 1 is well." }], "fr");
    const result = await handleGuardianInbound({ from: "+231770000111", text: "Comment va Finda ?" });
    expect(provider.mock.calls.map(([call]) => call.aiUsage.requestType)).toEqual(expect.arrayContaining(["agent_translate_to_en", "agent_translate_from_en"]));
    expect(sentToProvider()).not.toMatch(SECRETS);
    expect(result.response).toBe("Finda is well.");
  });

  it("hides the child of a caller who gave the code and name, in this message and in later ones", async () => {
    db.guardianConversation.findUnique.mockResolvedValue(conversation({ guardianId: null }));
    db.user.findMany.mockResolvedValue([]);
    db.student.findUnique.mockResolvedValue({ id: FINDA.id, user: FINDA.user });
    providerAnswers([{ action: "final", response: "Thank you. Ask me about Student 1." }]);
    const first = await handleGuardianInbound({ from: "+231770000111", text: "K7M2PQ Finda Pewu" });
    expect(first.response).toBe("Thank you. Ask me about Finda.");

    db.guardianConversation.findUnique.mockResolvedValue(conversation({ guardianId: null, state: { messages: [], grantedStudentIds: [FINDA.id] } }));
    await handleGuardianInbound({ from: "+231770000111", text: "Is finda in school?" });
    expect(sentToProvider()).not.toMatch(SECRETS);
  });

  it("keeps the real text in our own record", async () => {
    providerAnswers([{ action: "final", response: "Student 1 is well." }]);
    await handleGuardianInbound({ from: "+231770000111", text: "How is Finda?" });
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ input: { userInput: expect.stringContaining("How is Finda?") }, output: { response: "Finda is well." } }));
  });
});

describe("labels", () => {
  it("say so when two children share a first name, and change only whole words", () => {
    const labels = labelsFor([...studentPeople({ id: "a", name: "Ma Kollie" }), ...studentPeople({ id: "b", name: "Ma Saye" })]);
    expect(labels.hideTyped("Is ma at math class? Ma Saye is.")).toBe("Is Student 1 or Student 2 at math class? Student 2 is.");
  });
  it("leave titles alone that only share a surname, and leave unknown labels and other runs as they are", () => {
    const labels = labelsFor(studentPeople({ id: "a", name: "Finda Wilson" }));
    expect(labels.hide({ title: "The Wilson Cycle", by: "Finda Wilson", score: 4, none: null })).toEqual({ title: "The Wilson Cycle", by: "Student 1", score: 4, none: null });
    expect(labels.restore("Student 1 and Student 9")).toBe("Finda and Student 9");
    const nobody = labelsFor([]);
    expect(nobody.hideTyped("Student 1 says hi")).toBe("Student 1 says hi");
    expect(nobody.restoreArgs({ studentId: "Student 1" })).toEqual({ studentId: "Student 1" });
  });
  it("cover a child whose name is not on record", () => {
    const labels = labelsFor(studentPeople({ id: "a-1", name: null }));
    expect(labels.hideTyped("studentId=a-1")).toBe("studentId=Student 1");
    expect(labels.restore("Student 1 is well")).toBe("your child is well");
  });
});
