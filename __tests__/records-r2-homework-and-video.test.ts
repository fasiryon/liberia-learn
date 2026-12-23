import { beforeEach, describe, expect, it, vi } from "vitest";

// Defects T1 reproduced on the records batch 2f7a6c5d (T1-INTERIM review, 2026-12-23): R-1, R-2 and R-3.
const s = vi.hoisted(() => ({
  video: null as any,
  events: [] as any[],
  sub: null as any,
  audits: [] as any[],
  beforeWrite: null as null | (() => void),
  enrolled: true,
}));

vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "u1", role: "STUDENT", schoolId: "s1" }) }));
vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(),
  logAuditRequired: vi.fn(async (entry: any) => { s.audits.push(entry); }),
}));
vi.mock("@/lib/metrics/events", () => ({ recordMetricEvent: vi.fn() }));
vi.mock("@/lib/events/logLearningEvent", () => ({ logLearningEvent: vi.fn() }));
vi.mock("@/lib/assignments/targeting", () => ({ getAssignmentTargetStudentIds: async () => [] }));
vi.mock("@/lib/db", () => {
  // Evaluates the scalar conditions of a guarded write the way the database would.
  const holds = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, want]: [string, any]) => {
      if (key === "Student" || key === "Assignment") return s.enrolled;
      if (key === "OR") return want.some((part: any) => holds(row, part));
      const have = row[key] ?? (key === "teacherApproved" ? false : null);
      if (want && typeof want === "object" && "lte" in want) return have !== null && have <= want.lte;
      if (want && typeof want === "object" && "gt" in want) return have !== null && have > want.gt;
      return have === want;
    });
  const prisma: any = {
    lessonVideo: { findUnique: async () => s.video, update: vi.fn() },
    videoWatchEvent: {
      createMany: async ({ data }: any) => { s.events.push(data[0]); return { count: 1 }; },
      updateMany: async () => ({ count: 0 }),
    },
    learningEvent: { findFirst: async () => null },
    student: { findUnique: async () => ({ id: "st1" }), findFirst: async () => ({ id: "st1" }) },
    enrollment: { findUnique: async () => ({ id: "e1" }) },
    assignment: { findUnique: async () => ({ id: "a1", classId: "c1", Class: { schoolId: "s1" } }) },
    assignmentSubmission: {
      findUnique: async () => (s.sub ? { ...s.sub } : null),
      findUniqueOrThrow: async () => ({ ...s.sub }),
      upsert: async ({ create, update }: any) => {
        s.beforeWrite?.();
        s.sub = s.sub ? { ...s.sub, ...update } : { id: "x", ...create };
        return s.sub;
      },
      createMany: async ({ data }: any) => {
        s.beforeWrite?.();
        if (s.sub) return { count: 0 };
        s.sub = { id: "x", score: null, gradedAt: null, gradedBy: null, teacherApproved: false, approvedAt: null, ...data[0] };
        return { count: 1 };
      },
      updateMany: async ({ where, data }: any) => {
        if (!s.sub || !holds({ assignmentId: "a1", studentId: "st1", ...s.sub }, where)) return { count: 0 };
        s.sub = { ...s.sub, ...data };
        return { count: 1 };
      },
    },
  };
  // A failed transaction puts the row back, as the database does.
  prisma.$transaction = async (fn: any) => {
    const before = s.sub;
    try {
      return await fn(prisma);
    } catch (error) {
      if (s.sub?.id === "x" && !before) s.sub = null;
      throw error;
    }
  };
  return { prisma };
});

import { POST as watch } from "@/app/api/student/video/[videoId]/watch/route";
import { POST as sync } from "@/app/api/student/sync/route";
import { MAX_LESSON_VIDEO_SECONDS, validateLessonVideoFile } from "@/lib/lessons/videoUpload";

async function sendWatch(watchedSecs: number) {
  const req = new Request("http://localhost/w", { method: "POST", body: JSON.stringify({ watchedSecs, totalSecs: Math.max(1, watchedSecs) }) });
  return (await watch(req, { params: { videoId: "v" } })).status;
}

async function sendOffline(content = "OFFLINE TEXT", clientCreatedAt = "2026-12-01T10:00:00.000Z") {
  const req = new Request("http://localhost/api/student/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: [{
        protocolVersion: 1, operationId: "operation-0001", learnerId: "u1", schoolId: "s1",
        resourceType: "assignment_submission", resourceId: "a1", operationType: "assignment.submit",
        payload: { assignmentId: "a1", content }, clientCreatedAt, idempotencyKey: "operation-0001", dependencyIds: [],
      }],
    }),
  });
  return (await (await sync(req as any)).json()).results[0];
}

const pending = { id: "x", score: null, gradedAt: null, gradedBy: null, teacherApproved: false, approvedAt: null };

beforeEach(() => {
  s.video = { id: "v", status: "APPROVED", isActive: true, schoolId: "s1", durationSeconds: 62 };
  s.events = [];
  s.sub = null;
  s.audits = [];
  s.beforeWrite = null;
  s.enrolled = true;
});

describe("R-1: a video is never stored without its real length", () => {
  const file = (durationSeconds: number) => ({ fileName: "a.mp4", contentType: "video/mp4", size: 10, durationSeconds });
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5])("refuses a length of %s", (length) => {
    expect(() => validateLessonVideoFile(file(length))).toThrow(expect.objectContaining({ status: 400 }));
  });
  it.each([1, MAX_LESSON_VIDEO_SECONDS])("accepts a length of %s", (length) => {
    expect(() => validateLessonVideoFile(file(length))).not.toThrow();
  });
});

describe("R-2: rounding does not lose the last report", () => {
  it.each([63, 64])("stores position %s of a 62-second video as 62", async (position) => {
    expect(await sendWatch(position)).toBe(200);
    expect(s.events[0]).toMatchObject({ watchedSecs: 62, totalSecs: 62 });
  });
  it.each([65, 100000])("still refuses position %s", async (position) => {
    expect(await sendWatch(position)).toBe(400);
    expect(s.events).toHaveLength(0);
  });
});

describe("R-3: offline homework follows the online rules", () => {
  it("creates a first submission and audits it", async () => {
    expect(await sendOffline()).toMatchObject({ status: "synced" });
    expect(s.sub).toMatchObject({ content: "OFFLINE TEXT", turnedInAt: new Date("2026-12-01T10:00:00.000Z") });
    expect(s.audits).toEqual([expect.objectContaining({ action: "assignment.submitted" })]);
  });
  it("clears an AI grade that was given to the old text", async () => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date("2026-11-30T10:00:00Z"), aiGrade: 95, aiFeedback: "great", aiRationale: "r", aiGradedAt: new Date() };
    expect(await sendOffline()).toMatchObject({ status: "synced" });
    expect(s.sub).toMatchObject({ content: "OFFLINE TEXT", aiGrade: null, aiFeedback: null, aiRationale: null, aiGradedAt: null });
  });
  it.each([
    ["graded", { score: 80, gradedAt: new Date() }],
    ["approved", { teacherApproved: true, approvedAt: new Date() }],
  ])("does not touch work that is %s between the check and the write", async (_name, change) => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date("2026-11-30T10:00:00Z"), aiGrade: null };
    s.beforeWrite = () => { s.sub = { ...s.sub, ...change }; };
    expect(await sendOffline()).toMatchObject({ status: "conflict", resolutionHint: "assignment_graded_server_wins" });
    expect(s.sub.content).toBe("OLD");
    expect(s.audits).toHaveLength(0);
  });
  it("leaves no row behind when enrollment ended before the write", async () => {
    s.beforeWrite = () => { s.enrolled = false; };
    expect(await sendOffline()).toMatchObject({ status: "conflict", resolutionHint: "assignment_context_unavailable" });
    expect(s.sub).toBeNull();
    expect(s.audits).toHaveLength(0);
  });
  it("does not replace a newer online submission", async () => {
    s.sub = { ...pending, content: "NEWER ONLINE", turnedInAt: new Date("2026-12-05T10:00:00Z"), aiGrade: 70 };
    expect(await sendOffline()).toMatchObject({ status: "conflict", resolutionHint: "assignment_newer_server_version" });
    expect(s.sub).toMatchObject({ content: "NEWER ONLINE", aiGrade: 70 });
  });
  it("does not let a device clock set in the future block later work", async () => {
    const before = Date.now();
    expect(await sendOffline("FUTURE", "2099-01-01T00:00:00.000Z")).toMatchObject({ status: "synced" });
    expect(s.sub.turnedInAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(s.sub.turnedInAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
  it("lets the student revise work that an old sync stored with a future time (R2-1)", async () => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date(Date.now() + 30 * 86_400_000), aiGrade: 70 };
    expect(await sendOffline()).toMatchObject({ status: "synced" });
    expect(s.sub).toMatchObject({ content: "OFFLINE TEXT", aiGrade: null });
    expect(s.sub.turnedInAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
  it.each([5, 9 * 60_000])("keeps online work saved %s ms after the sync began (R3-1)", async (later) => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date("2026-11-30T10:00:00Z") };
    s.beforeWrite = () => { s.sub = { ...s.sub, content: "NEW ONLINE TEXT", turnedInAt: new Date(Date.now() + later) }; };
    expect(await sendOffline()).toMatchObject({ status: "conflict", resolutionHint: "assignment_newer_server_version" });
    expect(s.sub.content).toBe("NEW ONLINE TEXT");
  });
  it("still refuses graded work that carries a future time", async () => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date(Date.now() + 30 * 86_400_000), score: 80, gradedAt: new Date() };
    expect(await sendOffline()).toMatchObject({ status: "conflict", resolutionHint: "assignment_graded_server_wins" });
    expect(s.sub.content).toBe("OLD");
  });
  it("does not send unreleased AI grading back to the student device", async () => {
    s.sub = { ...pending, content: "OLD", turnedInAt: new Date("2026-11-30T10:00:00Z"), score: 80, gradedAt: new Date(), aiGrade: 95, aiRationale: "private" };
    const result = await sendOffline();
    expect(result.status).toBe("conflict");
    expect(JSON.stringify(result.serverState)).not.toMatch(/aiGrade|aiRationale|private/);
  });
});
