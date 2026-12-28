import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireRole = vi.hoisted(() => vi.fn());
const mockIsTeacherGenerationEnabled = vi.hoisted(() => vi.fn());
const mockClassFindUnique = vi.hoisted(() => vi.fn());
const mockStandardFindUnique = vi.hoisted(() => vi.fn());
const mockCurriculumFindUnique = vi.hoisted(() => vi.fn());
const mockCurriculumCreate = vi.hoisted(() => vi.fn());
const mockCurriculumUpdate = vi.hoisted(() => vi.fn());
const mockScheduledWorkCreate = vi.hoisted(() => vi.fn());
const mockEmbedLesson = vi.hoisted(() => vi.fn());
const mockLogAudit = vi.hoisted(() => vi.fn());
const mockEnqueueJob = vi.hoisted(() => vi.fn());
const mockIsQueueConfigured = vi.hoisted(() => vi.fn());
const mockDeferLessonEmbedding = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/rag/embeddingDeferral", () => ({ deferLessonEmbedding: mockDeferLessonEmbedding }));

vi.mock("@/lib/auth", () => ({
  requireRole: mockRequireRole,
}));

vi.mock("@/lib/serverFlags", async () => {
  const actual = await vi.importActual<any>("@/lib/serverFlags");
  return {
    ...actual,
    isTeacherGenerationEnabled: mockIsTeacherGenerationEnabled,
  };
});

vi.mock("@/lib/ai/rag/embeddingService", () => ({
  embedLesson: mockEmbedLesson,
}));

vi.mock("@/lib/audit", () => ({
  logAudit: mockLogAudit,
}));

vi.mock("@/lib/queue", () => ({
  JobType: {
    GENERATE_EMBEDDINGS: "GENERATE_EMBEDDINGS",
  },
  enqueueJob: mockEnqueueJob,
  isQueueConfigured: mockIsQueueConfigured,
  QueueUnavailableError: class extends Error { status = 503; },
}));

vi.mock("@/lib/db", () => {
  const prisma = {
    class: { findUnique: mockClassFindUnique },
    standard: { findUnique: mockStandardFindUnique },
    curriculumContent: {
      findUnique: mockCurriculumFindUnique,
      create: mockCurriculumCreate,
      update: mockCurriculumUpdate,
    },
    scheduledWork: { create: mockScheduledWorkCreate },
    $queryRaw: async () => [],
    $transaction: (run: (tx: unknown) => unknown): unknown => run(prisma),
  };
  return { prisma };
});

import { POST } from "@/app/api/teacher/lessons/route";

function makeReq(body: unknown) {
  return new Request("http://localhost/api/teacher/lessons", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as any;
}

const teacherUser = { id: "teacher-1", role: "TEACHER", schoolId: "school-1" };
const validBody = {
  classId: "class-1",
  title: "Equivalent Fractions",
  content: "Equivalent fractions name the same amount in different ways.",
  assessmentQuestions: ["What makes two fractions equivalent?"],
  estimatedMinutes: 40,
  status: "draft",
  standardCode: "LR-MATH-G4_6-01",
};

beforeEach(() => {
  process.env.P2A_PROVENANCE_WRITERS_DISABLED = "true";
  vi.clearAllMocks();
  mockRequireRole.mockResolvedValue(teacherUser);
  mockIsTeacherGenerationEnabled.mockReturnValue(true);
  mockClassFindUnique.mockResolvedValue({
    id: "class-1",
    name: "Grade 5 Math",
    subject: "MATH",
    schoolId: "school-1",
    teacherId: "teacher-1",
    enrollments: [{ Student: { currentGrade: 5 } }],
  });
  mockStandardFindUnique.mockResolvedValue({
    code: "LR-MATH-G4_6-01",
    description: "Equivalent fractions",
  });
  mockCurriculumFindUnique.mockResolvedValue(null);
  mockCurriculumCreate.mockResolvedValue({
    id: "content-1",
    contentId: "teacher-class-1-equivalent-fractions-123",
    status: "draft",
  });
  mockScheduledWorkCreate.mockResolvedValue({
    id: "sched-1",
  });
  mockEmbedLesson.mockResolvedValue(undefined);
  mockEnqueueJob.mockResolvedValue(true); // enqueueJob returns true when SQS accepts the send
  mockIsQueueConfigured.mockReturnValue(false);
  mockDeferLessonEmbedding.mockResolvedValue(undefined);
  mockLogAudit.mockResolvedValue(undefined);
});

describe("POST /api/teacher/lessons", () => {
  it("save draft stores with status draft", async () => {
    const res = await POST(makeReq(validBody));

    expect(res.status).toBe(200);
    expect(mockCurriculumCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "draft",
          teacherCreated: true,
        }),
      })
    );
    expect(mockScheduledWorkCreate).not.toHaveBeenCalled();
  });

  it("compatibility mode cannot publish without canonical provenance authority", async () => {
    const res = await POST(makeReq({ ...validBody, status: "published" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "P2A_PROVENANCE_AUTHORITY_REQUIRED" });
    expect(mockCurriculumCreate).not.toHaveBeenCalled();
    expect(mockScheduledWorkCreate).not.toHaveBeenCalled();
  });

  const { assessmentQuestions: _questions, estimatedMinutes: _minutes, ...wordsOnly } = validBody;

  it("saves a lesson without questions or a length, and makes up neither", async () => {
    expect((await POST(makeReq(wordsOnly))).status).toBe(200);
    const { payload } = mockCurriculumCreate.mock.calls[0][0].data;
    expect(payload.body).toBe(validBody.content);
    expect(payload).not.toHaveProperty("assessmentQuestions");
    expect(payload).not.toHaveProperty("estimatedMinutes");
  });

  it("keeps the questions and length already stored when a later save leaves them out", async () => {
    const stored = { id: "content-1", contentId: "lesson-1", teacherCreated: true, editedById: "teacher-1", schoolId: "school-1",
      payload: { createdByUserId: "teacher-1", copiedByUserId: "teacher-1", assessmentQuestions: ["Which is more, 1/2 or 1/3?"], estimatedMinutes: 30 } };
    mockCurriculumFindUnique.mockResolvedValue(stored);
    mockCurriculumUpdate.mockResolvedValue(stored);
    expect((await POST(makeReq({ ...wordsOnly, contentId: "lesson-1" }))).status).toBe(200);
    expect(mockCurriculumUpdate.mock.calls[0][0].data.payload).toMatchObject({
      body: validBody.content, copiedByUserId: "teacher-1", assessmentQuestions: ["Which is more, 1/2 or 1/3?"], estimatedMinutes: 30,
    });
  });

  it.each(["curriculumV2", "lessonExperience"])("does not write over a lesson made of steps (%s)", async (key) => {
    const stored = { id: "content-1", contentId: "lesson-1", teacherCreated: true, editedById: "teacher-1", schoolId: "school-1",
      payload: { createdByUserId: "teacher-1", copiedByUserId: "teacher-1", [key]: { scenes: [{ id: "s1" }] } } };
    mockCurriculumFindUnique.mockResolvedValue(stored);
    mockCurriculumUpdate.mockResolvedValue(stored);
    const res = await POST(makeReq({ ...wordsOnly, contentId: "lesson-1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This lesson is made of steps. Saving from this page would remove them, so nothing was changed." });
    expect(mockCurriculumUpdate).not.toHaveBeenCalled();
  });

  it("queues embeddings when SQS is configured", async () => {
    mockIsQueueConfigured.mockReturnValue(true);

    const res = await POST(makeReq(validBody));

    expect(res.status).toBe(200);
    expect(mockEnqueueJob).toHaveBeenCalledWith(
      "GENERATE_EMBEDDINGS",
      expect.objectContaining({ lessonId: "content-1" })
    );
    expect(mockEmbedLesson).not.toHaveBeenCalled();
    expect(mockDeferLessonEmbedding).not.toHaveBeenCalled();
  });

  it("defers the embedding (no inline embedding) when no queue is configured — founder DEFER", async () => {
    mockIsQueueConfigured.mockReturnValue(false);

    const res = await POST(makeReq(validBody));

    expect(res.status).toBe(200);
    expect(mockEmbedLesson).not.toHaveBeenCalled();
    expect(mockDeferLessonEmbedding).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: "content-1", reason: "QUEUE_NOT_CONFIGURED", removeStaleChunks: true })
    );
  });
});
