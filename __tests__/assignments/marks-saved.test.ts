import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** A mark is out of what the work is worth. The software's suggestion is a percent until a teacher approves it. */
const db = vi.hoisted(() => ({
  find: vi.fn(), update: vi.fn(), updateMany: vi.fn(), many: vi.fn(), upsert: vi.fn(), assignment: vi.fn(), session: vi.fn(),
}));
const sent = vi.hoisted(() => ({ push: vi.fn(async () => undefined), sms: vi.fn(async () => undefined), inbox: vi.fn(async () => undefined), graded: vi.fn(async () => undefined) }));
vi.mock("@/lib/db", () => ({ prisma: {
  assignmentSubmission: { findUnique: db.find, update: db.update, updateMany: db.updateMany, findMany: db.many, upsert: db.upsert },
  assignment: { findUnique: db.assignment },
  smsSession: { findFirst: db.session, update: vi.fn() }, smsResponse: { create: vi.fn() },
} }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "teacher", role: "TEACHER", schoolId: "school" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/assignment-notifications", () => ({ notifyAssignmentGraded: sent.graded }));
vi.mock("@/lib/notifications/inboxService", () => ({ createInboxNotification: sent.inbox }));
vi.mock("@/lib/push/sendPush", () => ({ sendPushToUser: sent.push }));
vi.mock("@/lib/guardian/sms-service", () => ({ sendGuardianSMS: sent.sms }));
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: vi.fn(async () => undefined) }));
vi.mock("@/lib/sms", () => ({ sendSMS: vi.fn(async () => ({ ok: true })) }));

import { assignmentWork } from "@/lib/gam/seenWork";
import { PATCH as gradeByAssignment } from "@/app/api/teacher/assignments/[id]/grade/route";
import { POST as gradeSubmission } from "@/app/api/teacher/assignments/submissions/[submissionId]/grade/route";
import { POST as approve } from "@/app/api/teacher/assignments/submissions/[submissionId]/approve/route";
import { POST as approveAll } from "@/app/api/teacher/assignments/bulk-approve/route";
import { POST as smsReply } from "@/app/api/webhooks/sms-reply/route";

const Class = { schoolId: "school", teacherId: "teacher", name: "7A", subject: "MATH", School: { name: "School" } };
const row = (extra: object = {}) => ({
  id: "sub", assignmentId: "work", ...READ, aiGrade: 85, aiFeedback: "Good", aiRationale: "Clear steps.",
  Assignment: { id: "work", title: "Fractions", points: 20, classId: "class", contentId: null, Class },
  Student: { id: "pupil", user: { id: "pupil-user", name: "Pupil", email: null }, guardians: [{ guardianId: "guardian" }] }, ...extra,
});
const READ = { turnedInAt: new Date("2027-01-12T09:00:00.000Z"), content: "What the teacher read" }, SEEN = assignmentWork(READ);
/** Work sent from a device carries the device's time, so new text can have the time of the old one. */
const REPLACED: [string, object][] = [["later", { turnedInAt: new Date("2027-01-12T10:00:00.000Z"), content: "New text" }], ["with the same hand-in time", { ...READ, content: "New text" }]];
const post = (body: object) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify({ seenWork: SEEN, ...body }) });
const saved = () => [...db.update.mock.calls, ...db.updateMany.mock.calls].map(([call]) => call.data.score);

beforeEach(() => {
  vi.clearAllMocks();
  db.find.mockResolvedValue(row());
  db.update.mockImplementation(async ({ data }) => ({ id: "sub", ...data }));
  db.updateMany.mockResolvedValue({ count: 1 });
  db.assignment.mockResolvedValue({ id: "work", title: "Fractions", points: 20, Class });
});

describe("a typed mark", () => {
  const routes = [
    ["the assignments page", (grade: number) => gradeByAssignment(post({ grade, feedback: "Good work" }), { params: { id: "sub" } })],
    ["the marking page", (grade: number) => gradeSubmission(post({ grade, feedback: "Good work" }), { params: { submissionId: "sub" } })],
    ["changing a suggestion", (overrideGrade: number) => approve(post({ overrideGrade }), { params: { submissionId: "sub" } })],
  ] as const;

  it.each(routes)("%s refuses more than the work is worth, and saves nothing", async (_name, send) => {
    const response = await send(21);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("from 0 to 20");
    expect(db.update).not.toHaveBeenCalled();
    expect(sent.push).not.toHaveBeenCalled();
    expect(sent.sms).not.toHaveBeenCalled();
  });

  it.each(routes)("%s saves full marks and tells people the real total", async (_name, send) => {
    expect((await send(20)).status).toBe(200);
    expect(saved()).toEqual([20]);
    await vi.waitFor(() => expect(JSON.stringify([sent.push.mock.calls, sent.sms.mock.calls, sent.inbox.mock.calls])).toContain("20/20"));
    expect(JSON.stringify([sent.push.mock.calls, sent.sms.mock.calls, sent.inbox.mock.calls])).not.toContain("/100");
    for (const [call] of sent.graded.mock.calls as unknown as [{ points: number }][]) expect(call.points).toBe(20);
  });

  it("can be more than 100 when the work is worth more", async () => {
    db.find.mockResolvedValue(row({ Assignment: { ...row().Assignment, points: 150 } }));
    expect((await gradeSubmission(post({ grade: 140 }), { params: { submissionId: "sub" } })).status).toBe(200);
    expect(saved()).toEqual([140]);
  });
});

describe("a mark changed since the page was opened", () => {
  const send = (expectedScore: number | null) => gradeSubmission(post({ grade: 12, expectedScore }), { params: { submissionId: "sub" } });
  it("is refused when another mark is stored", async () => {
    db.find.mockResolvedValue(row({ score: 15 }));
    const response = await send(null);
    expect([response.status, (await response.json()).code]).toEqual([409, "MARK_CHANGED"]);
    expect(db.update).not.toHaveBeenCalled();
  });
  it("is refused when it changes while saving, and nobody is told", async () => {
    db.find.mockResolvedValue(row({ score: null }));
    db.update.mockRejectedValue(Object.assign(new Error("gone"), { code: "P2025" }));
    expect((await send(null)).status).toBe(409);
    expect(db.update.mock.calls[0][0].where).toEqual({ id: "sub", score: null, ...READ });
    expect(sent.graded).not.toHaveBeenCalled();
  });
  it("is saved when nothing changed", async () => {
    db.find.mockResolvedValue(row({ score: 15 }));
    expect((await send(15)).status).toBe(200);
  });
});

describe("work replaced after the page was opened", () => {
  const at = { params: { submissionId: "sub" } };
  const saves: [string, () => Promise<Response>][] = [
    ["the marking page", () => gradeSubmission(post({ grade: 12, feedback: "Good work", expectedScore: null }), at)],
    ["the assignments page", () => gradeByAssignment(post({ grade: 12, feedback: "Good work" }), { params: { id: "sub" } })],
    ["the suggestion", () => approve(post({ expectedMark: 17 }), at)],
  ];
  it.each(saves.flatMap(([name, save]) => REPLACED.map(([when, work]) => [name, when, save, work] as const)))("is not marked: %s, replaced %s", async (_name, _when, save, work) => {
    db.find.mockResolvedValue(row({ score: null, ...work }));
    const response = await save();
    expect([response.status, (await response.json()).code]).toEqual([409, "WORK_CHANGED"]);
    expect(saved()).toEqual([]);
  });
  it.each(saves)("is not marked when it is replaced while saving: %s", async (_name, save) => {
    db.find.mockResolvedValueOnce(row({ score: null })).mockResolvedValue(row({ score: null, ...REPLACED[1][1] }));
    db.update.mockRejectedValue(Object.assign(new Error("gone"), { code: "P2025" }));
    db.updateMany.mockResolvedValue({ count: 0 });
    expect((await save()).status).toBe(409);
    expect([...db.update.mock.calls, ...db.updateMany.mock.calls][0][0].where).toMatchObject(READ);
    expect([sent.graded, sent.push, sent.sms, sent.inbox].flatMap((spy) => spy.mock.calls)).toEqual([]);
  });
  it("in bulk, stays waiting", async () => {
    db.many.mockResolvedValue([row(), row({ id: "replaced", ...REPLACED[1][1] }), row({ id: "unsaid" })]);
    const response = await approveAll(post({ assignmentId: "work", marks: { sub: 17, replaced: 17, unsaid: 17 }, seenWork: { sub: SEEN, replaced: SEEN } }));
    expect(await response.json()).toMatchObject({ approvedIds: ["sub"], waiting: 2 });
    expect(db.updateMany.mock.calls.map(([call]) => call.where)).toEqual([{ id: "sub", teacherApproved: false, aiGrade: 85, ...READ }]);
  });
  it.each(saves.slice(0, 2))("a page that does not say what it showed is asked to reload: %s", async (name) => {
    const old = post({ grade: 12, feedback: "Good work", seenWork: undefined });
    const response = name === "the marking page" ? await gradeSubmission(old, at) : await gradeByAssignment(old, { params: { id: "sub" } });
    expect([response.status, (await response.json()).error]).toEqual([400, "Reload the page, read the work and mark it again."]);
    expect(saved()).toEqual([]);
  });
});

describe("approving the software's suggestion", () => {
  it("saves its share of the points: 85% of 20 is 17", async () => {
    expect((await approve(post({ expectedMark: 17 }), { params: { submissionId: "sub" } })).status).toBe(200);
    expect(saved()).toEqual([17]);
  });

  it("refuses when the teacher was shown a different mark", async () => {
    expect((await approve(post({ expectedMark: 16 }), { params: { submissionId: "sub" } })).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("refuses when the page does not say which mark it showed", async () => {
    expect((await approve(post({}), { params: { submissionId: "sub" } })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("asks for a typed mark where 50 may only be a placeholder, and accepts one", async () => {
    db.find.mockResolvedValue(row({ aiGrade: 50 }));
    expect((await approve(post({ expectedMark: 10 }), { params: { submissionId: "sub" } })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
    expect((await approve(post({ overrideGrade: 10 }), { params: { submissionId: "sub" } })).status).toBe(200);
    expect(saved()).toEqual([10]);
  });

  it("in bulk, saves each shown mark, and leaves placeholders and changed ones waiting", async () => {
    db.many.mockResolvedValue([row(), row({ id: "blocked", aiGrade: 50 }), row({ id: "changed", aiGrade: 40 }), row({ id: "late", aiGrade: 90 })]);
    const response = await approveAll(post({ assignmentId: "work", marks: { sub: 17, blocked: 10, changed: 9 }, seenWork: { sub: SEEN, blocked: SEEN, changed: SEEN } }));
    expect(await response.json()).toEqual({ ok: true, approved: 1, approvedIds: ["sub"], waiting: 3, changed: 0 });
    const writes = [...db.update.mock.calls, ...db.updateMany.mock.calls].map(([call]) => call);
    expect(JSON.stringify(writes)).not.toMatch(/blocked|changed|late/);
    expect(writes.map((call) => call.data.score)).toEqual([17]);
    expect(JSON.stringify(sent.sms.mock.calls)).toContain("17/20");
  });
});

/** The table as another teacher left it: a write only lands on work that still matches. */
const marked = (id: string) => db.updateMany.mockImplementation(async ({ where }) => ({ count: where.teacherApproved === false && typeof where.aiGrade === "number" && where.id !== id ? 1 : 0 }));

describe("work marked by hand while a suggestion is being approved", () => {
  it.each([["the suggestion", { expectedMark: 17 }], ["a changed mark", { overrideGrade: 12 }]])("keeps the mark given by hand: %s", async (_name, body) => {
    marked("sub");
    const response = await approve(post(body), { params: { submissionId: "sub" } });
    expect(response.status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
    expect(sent.push).not.toHaveBeenCalled();
    expect(sent.sms).not.toHaveBeenCalled();
  });

  it("in bulk, counts and messages only the work that changed", async () => {
    const other = { id: "pupil-2", user: { id: "pupil-user-2", name: "Second", email: null }, guardians: [{ guardianId: "guardian-2" }] };
    db.many.mockResolvedValue([row(), row({ id: "typed", Student: other })]);
    marked("typed");
    const response = await approveAll(post({ assignmentId: "work", marks: { sub: 17, typed: 17 }, seenWork: { sub: SEEN, typed: SEEN } }));
    expect(await response.json()).toEqual({ ok: true, approved: 1, approvedIds: ["sub"], waiting: 0, changed: 1 });
    expect(db.update).not.toHaveBeenCalled();
    expect(sent.push).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([sent.push.mock.calls, sent.sms.mock.calls])).not.toMatch(/pupil-user-2|guardian-2/);
  });
});

describe("a quiz answered by text message", () => {
  it("is saved as a share of the points", async () => {
    process.env.AT_WEBHOOK_SECRET = "secret";
    db.upsert.mockResolvedValue({});
    db.session.mockResolvedValue({
      id: "s", assignmentId: "work", studentId: "pupil", score: 2, currentIndex: 2, expiresAt: new Date(Date.now() + 60_000),
      questions: [0, 1, 2].map((index) => ({ index, text: "Q", options: ["a", "b", "c", "d"], correct: 0 })),
      assignment: { title: "Fractions", points: 20, Class: { teacherId: "teacher" } }, student: { name: "Pupil" },
    });
    const raw = "from=%2B231770000111&text=B&id=marks-share";
    const response = await smsReply(new Request("http://localhost/x", {
      method: "POST", body: raw,
      headers: { "content-type": "application/x-www-form-urlencoded", "x-at-signature": createHmac("sha256", "secret").update(raw).digest("hex") },
    }) as never);
    expect(response.status).toBe(200);
    // 2 of 3 right on work worth 20.
    expect(db.upsert.mock.calls[0][0].create.score).toBe(13);
    expect(db.upsert.mock.calls[0][0].update.score).toBe(13);
  });
});
