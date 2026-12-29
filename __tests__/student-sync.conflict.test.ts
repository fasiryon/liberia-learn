import { describe, it, expect, vi, beforeEach } from "vitest";
const eligibility = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
const canonicalCompletion = vi.hoisted(() => vi.fn());
vi.mock("@/lib/student/completeScheduledLesson", async (original) => ({ ...(await original<object>()), completeScheduledLesson: canonicalCompletion }));
vi.mock("@/lib/student/labEligibility", async () => {
  const actual = await vi.importActual<typeof import("@/lib/student/labEligibility")>("@/lib/student/labEligibility");
  return { ...actual, loadAuthorizedPracticalSessions: eligibility };
});

vi.mock("@/lib/homework/recordSubmission", async (real) => ({ ...(await real<typeof import("@/lib/homework/recordSubmission")>()), recordHomeworkSubmission: record }));
vi.mock("@/lib/auth", () => ({
  requireRole: vi.fn().mockResolvedValue({
    id: "student-1",
    role: "STUDENT",
    schoolId: "school-1",
  }),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    learningEvent: {
      findFirst: vi.fn(),
    },
    student: {
      findUnique: vi.fn(),
    },
    scheduledWork: {
      findFirst: vi.fn(),
    },
    studentProgress: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    attendanceRecord: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    labSession: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(),
}));

vi.mock("@/lib/metrics/events", () => ({
  recordMetricEvent: vi.fn(),
}));

vi.mock("@/lib/events/logLearningEvent", () => ({
  logLearningEvent: vi.fn(),
}));

import { POST } from "@/app/api/student/sync/route";
import { prisma } from "@/lib/db";
import { logLearningEvent } from "@/lib/events/logLearningEvent";

describe("student sync conflict detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canonicalCompletion.mockResolvedValue({ completedAt: new Date("2026-02-20T12:00:10.000Z"), exitTicketScore: 70, replayed: true });
    eligibility.mockResolvedValue([{ session: { id: "lab-session-1" } }]);
    (prisma.student.findUnique as any).mockResolvedValue({ id: "student-rec-1", userId: "student-1" });
    (prisma.student as any).findFirst = vi.fn().mockResolvedValue({ id: "student-rec-1" });
    (prisma.scheduledWork.findFirst as any).mockResolvedValue({ id: "sw-1" });
  });

  it.each([[false, null, null], [true, 41, "AI ONLY"]])("homework already marked, AI score reviewed %s: sends the pupil only reviewed AI scores", async (aiReviewed, aiScore, aiFeedback) => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    record.mockResolvedValue({ ok: false, refusal: "marked", current: { id: "sub-1", homeworkId: "hw-1", answers: ["old"], submittedAt: new Date("2026-02-20T12:00:00.000Z"), teacherScore: 80, aiReviewed, aiScore: 41, aiFeedback: "AI ONLY" } });
    const res = await POST(new Request("http://localhost/api/student/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      items: [{ entity: "submission", opId: "op-hw-1", payload: { homeworkId: "hw-1", answers: ["new"], clientUpdatedAt: "2026-02-20T13:00:00.000Z" } }],
    }) }) as any);
    const { results } = await res.json();
    expect(results[0]).toMatchObject({ status: "conflict", resolutionHint: "submission_graded_server_wins", serverState: { id: "sub-1", answers: ["old"], teacherScore: 80, aiScore, aiFeedback } });
  });

  it("hands homework to its one writer with the device's time, and says when newer answers were kept", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    record.mockResolvedValue({ ok: false, refusal: "newer", current: { id: "sub-1", answers: ["newer"], aiReviewed: false } });
    const res = await POST(new Request("http://localhost/api/student/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      items: [{ entity: "submission", opId: "op-hw-2", payload: { homeworkId: "hw-1", answers: ["old"], clientUpdatedAt: "2026-02-20T11:00:00.000Z" } }],
    }) }) as any);
    expect((await res.json()).results[0]).toMatchObject({ status: "conflict", resolutionHint: "submission_last_write_wins_by_timestamp", serverState: { answers: ["newer"] } });
    expect(record).toHaveBeenCalledWith({ homeworkId: "hw-1", studentId: "student-1", pupil: { schoolId: "school-1", currentGrade: null }, answers: ["old"], writtenAt: new Date("2026-02-20T11:00:00.000Z") });
  });

  function observation(overrides: Record<string, unknown> = {}) {
    return {
      protocolVersion: 1,
      operationId: "observation-1",
      learnerId: "student-1",
      schoolId: "school-1",
      resourceType: "learning_observation",
      resourceId: "g4-frac-diagnostic-equal-parts",
      operationType: "learning_observation.append",
      payload: {
        itemId: "g4-frac-diagnostic-equal-parts",
        itemVersion: "1.0.0",
        hintsUsed: 0,
        aiAssisted: false,
      },
      clientCreatedAt: "2026-09-12T12:00:00.000Z",
      idempotencyKey: "observation-1",
      dependencyIds: [],
      ...overrides,
    };
  }

  it.each([{ bundleId: "bundle" }, {
    bundleId: "bundle", bundleVersion: "1", bundleContentHash: "a".repeat(64), itemId: "lesson", itemVersion: "1", itemKind: "LESSON",
  }])("rejects partial and complete governed pins before legacy progress writes", async pins => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    (prisma.scheduledWork.findFirst as any).mockResolvedValue({ id: "sw-1", ...pins });
    const req = new Request("http://localhost/api/student/sync", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ id: "governed-op", entity: "studentProgress", scheduledWorkId: "sw-1", completedAt: "2026-02-20T12:00:00.000Z" }] }),
    });
    const response = await POST(req as any);
    const data = await response.json();
    expect(data.results[0]).toMatchObject({ status: "rejected", resolutionHint: "governed_student_state_references_unavailable" });
    expect(prisma.studentProgress.upsert).not.toHaveBeenCalled();
  });

  it("acknowledges stale completion time through the canonical replay contract", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    (prisma.studentProgress.findUnique as any).mockResolvedValue({
      completedAt: new Date("2026-02-20T12:00:10.000Z"),
    });

    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            id: "op-1",
            entity: "studentProgress",
            scheduledWorkId: "sw-1",
            completedAt: "2026-02-20T12:00:00.000Z",
            clientUpdatedAt: "2026-02-20T12:00:00.000Z",
          },
        ],
      }),
    });

    const res = await POST(req as any);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.results[0]).toMatchObject({ status: "synced", serverState: { completedAt: "2026-02-20T12:00:10.000Z", exitTicketScore: 70, replayed: true } });
    expect(canonicalCompletion).toHaveBeenCalledWith({ user: expect.objectContaining({ id: "student-1", schoolId: "school-1" }), scheduledWorkId: "sw-1", exitTicketAnswers: [] });
    expect(prisma.studentProgress.upsert).not.toHaveBeenCalled();
  });

  it("keeps the work of a lesson that is not ready on the device, without completion or credit", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    canonicalCompletion.mockRejectedValueOnce(Object.assign(new Error("not ready"), { status: 409, code: "lesson_not_ready_for_students" }));
    const answers = [{ questionIndex: 0, answer: "one half" }];
    const res = await POST(new Request("http://localhost/api/student/sync", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ id: "op-3", entity: "studentProgress", scheduledWorkId: "sw-1", completedAt: "2026-02-20T12:00:00.000Z", payload: { exitTicketAnswers: answers } }] }) }) as any);
    const data = await res.json();
    expect(data.synced).toBe(0);
    expect(data.results[0]).toMatchObject({ opId: "op-3", status: "conflict", resolutionHint: "lesson_not_ready_for_students", clientState: { exitTicketAnswers: answers } });
    expect(prisma.studentProgress.upsert).not.toHaveBeenCalled();
    expect((prisma.learningEvent as any).create?.mock?.calls ?? []).toEqual([]);
  });

  it("skips replayed offline events idempotently", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue({ id: "evt-1" });

    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            id: "op-2",
            entity: "studentProgress",
            scheduledWorkId: "sw-2",
            completedAt: "2026-02-20T12:00:00.000Z",
            clientUpdatedAt: "2026-02-20T12:00:00.000Z",
            clientEventId: "client-2",
          },
        ],
      }),
    });

    const res = await POST(req as any);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.results[0].status).toBe("rejected");
    expect(prisma.studentProgress.upsert).not.toHaveBeenCalled();
  });

  it("records an offline learning observation as raw telemetry only", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1, items: [observation()] }),
    });

    const res = await POST(req as any);
    const data = await res.json();
    expect(data.results[0]).toMatchObject({ status: "synced", resolutionHint: "raw_observation_recorded" });
    expect(logLearningEvent).toHaveBeenCalledWith(expect.objectContaining({
      studentId: "student-rec-1",
      eventType: "learning.observation.received",
      status: "raw_observation",
      metadata: expect.objectContaining({ evidenceAdmission: "NOT_AUTOMATIC" }),
    }), { throwOnError: true });
  });

  it("rejects offline mastery claims and cross-tenant observations", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    const masteryClaim = observation({
      payload: { itemId: "g4-frac-diagnostic-equal-parts", masteryScore: 1 },
    });
    const crossTenant = observation({ operationId: "observation-2", idempotencyKey: "observation-2", schoolId: "school-2" });
    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1, items: [masteryClaim, crossTenant] }),
    });

    const res = await POST(req as any);
    const data = await res.json();
    expect(data.results.map((result: { resolutionHint: string }) => result.resolutionHint)).toEqual([
      "offline_client_cannot_assert_mastery",
      "tenant_or_student_identity_mismatch",
    ]);
    expect(logLearningEvent).not.toHaveBeenCalled();
  });

  it("deduplicates an offline observation against the raw-observation event type", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue({
      id: "event-1",
      metadata: { operationFingerprint: "different-is-rejected" },
    });
    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1, items: [observation()] }),
    });

    const res = await POST(req as any);
    const data = await res.json();
    expect((prisma.learningEvent.findFirst as any).mock.calls[0][0].where.eventType).toBe("learning.observation.received");
    expect(data.results[0].status).toBe("rejected");
    expect(logLearningEvent).not.toHaveBeenCalled();
  });

  it("keeps an offline lab score provisional and cannot set mastery", async () => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    (prisma.labSession.findUnique as any).mockResolvedValue({
      id: "lab-session-1",
      studentId: "student-1",
      schoolId: "school-1",
      completedAt: null,
    });
    const req = new Request("http://localhost/api/student/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        protocolVersion: 1,
        items: [{
          protocolVersion: 1,
          operationId: "lab-observation-1",
          learnerId: "student-1",
          schoolId: "school-1",
          resourceType: "lab_session",
          resourceId: "lab-session-1",
          operationType: "lab_session.merge",
          payload: { score: 100, completedAt: "2026-09-12T12:00:00.000Z", masteryUpdated: true },
          clientCreatedAt: "2026-09-12T12:00:00.000Z",
          idempotencyKey: "lab-observation-1",
          dependencyIds: [],
        }],
      }),
    });

    const response = await POST(req as any);
    expect(response.status).toBe(200);
    // AT-LAB-STUDENT-SCORE: the client score is a labelled observation; labSession.score stays teacher-only.
    expect(prisma.labSession.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ masteryUpdated: false, observations: { provisionalScore: { value: 100, scorer: "STUDENT_CLIENT" } } }),
    }));
    expect((prisma.labSession.update as any).mock.calls[0][0].data).not.toHaveProperty("score");
    expect(logLearningEvent).toHaveBeenCalledWith(expect.objectContaining({
      status: "provisional",
      metadata: expect.objectContaining({ evidenceAdmission: "NOT_AUTOMATIC", masteryUpdated: false }),
    }));
  });
  it.each([false, true])("offline lab response minimizes grading data and obeys eligibility (eligible=%s)", async (eligible) => {
    (prisma.learningEvent.findFirst as any).mockResolvedValue(null);
    (prisma.labSession.findUnique as any).mockResolvedValue({ id: "lab-session-1", labId: "practical", studentId: "student-1",
      schoolId: "school-1", startedAt: new Date(), completedAt: new Date(), aiAnalysis: "SECRET", teacherFeedback: "SECRET", score: 80 });
    eligibility.mockResolvedValue(eligible ? [{ session: { id: "lab-session-1" } }] : []);
    const request = new Request("http://localhost/api/student/sync", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1, items: [observation({ resourceType: "lab_session", resourceId: "lab-session-1",
        operationType: "lab_session.merge", payload: { completedAt: "2026-09-12T12:00:00.000Z" } })] }) });
    const body = await (await POST(request as any)).json();
    expect(body.results[0].status).toBe(eligible ? "conflict" : "rejected");
    expect(JSON.stringify(body)).not.toContain("SECRET");
    expect(prisma.labSession.update).not.toHaveBeenCalled();
  });
});
