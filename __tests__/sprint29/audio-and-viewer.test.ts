/**
 * Sprint 29 — Lesson Viewer Fix + ElevenLabs Audio Narration
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Hoisted mocks ─────────────────────────────────────────────────────────────

const mockRequireRole = vi.hoisted(() => vi.fn());
const mockLogAudit = vi.hoisted(() => vi.fn());
const mockGenerateSpeech = vi.hoisted(() => vi.fn());
const mockUploadBinaryToSupabase = vi.hoisted(() => vi.fn());
const mockLessonAudioUpsert = vi.hoisted(() => vi.fn());
const mockLessonAudioUpdate = vi.hoisted(() => vi.fn());
const mockCurriculumContentFindFirst = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({ requireRole: mockRequireRole }));
vi.mock("@/lib/audit", () => ({ logAudit: mockLogAudit }));
vi.mock("@/lib/elevenlabs", () => ({
  generateSpeech: mockGenerateSpeech,
  estimateElevenLabsCostUsd: vi.fn(() => 0.04),
  ELEVENLABS_MODEL: "eleven_turbo_v2",
}));
// The spending limit has its own tests in ai.directCallLimit.test.ts. Here it always allows the call.
vi.mock("@/lib/ai/directSpend", () => ({ reserveAiLimit: vi.fn(async () => ({ record: async () => {}, keep: () => {}, release: async () => {} })) }));
vi.mock("@/lib/supabaseStorage", () => ({ uploadBinaryToSupabase: mockUploadBinaryToSupabase }));
vi.mock("@/lib/db", () => ({
  prisma: {
    lessonAudio: { upsert: mockLessonAudioUpsert, update: mockLessonAudioUpdate },
    curriculumContent: { findFirst: mockCurriculumContentFindFirst },
  },
}));

// ── Imports ────────────────────────────────────────────────────────────────────

import { selectLessonBody } from "@/lib/lessons";
import { getPlayableAudioParts } from "@/components/student/LessonAudioPlayer";

// ── selectLessonBody ───────────────────────────────────────────────────────────

describe("selectLessonBody", () => {
  it("returns body_standard when present and longest", () => {
    const payload = {
      body_standard: "A".repeat(600),
      body: "B".repeat(100),
    };
    expect(selectLessonBody(payload, "standard")).toBe(payload.body_standard);
  });

  it("falls back to body when body_standard is absent", () => {
    const payload = { body: "Fallback body content here" };
    expect(selectLessonBody(payload, "standard")).toBe("Fallback body content here");
  });

  it("returns empty string when no body fields present", () => {
    expect(selectLessonBody({}, "standard")).toBe("");
  });
});

// ── getPlayableAudioParts ─────────────────────────────────────────────────────

describe("getPlayableAudioParts", () => {
  it("returns parts when status is GENERATED", () => {
    const audio = {
      status: "GENERATED",
      audioParts: [
        { partNumber: 1, storageUrl: "https://cdn.example.com/part1.mp3", status: "GENERATED" },
      ],
    };
    const parts = getPlayableAudioParts(audio);
    expect(parts).toHaveLength(1);
    expect(parts[0].storageUrl).toBe("https://cdn.example.com/part1.mp3");
  });

  it("returns empty array when status is NOT_GENERATED", () => {
    const audio = {
      status: "NOT_GENERATED",
      audioParts: [{ partNumber: 1, storageUrl: "https://cdn.example.com/part1.mp3", status: "GENERATED" }],
    };
    expect(getPlayableAudioParts(audio)).toHaveLength(0);
  });

  it("returns empty array for null input", () => {
    expect(getPlayableAudioParts(null)).toHaveLength(0);
  });
});

// ── POST /api/teacher/lessons/[id]/regenerate-audio ───────────────────────────

describe("POST regenerate-audio", () => {
  const TEACHER = { id: "teacher-1", schoolId: "school-1" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue(TEACHER);
    mockLessonAudioUpsert.mockResolvedValue({});
    mockGenerateSpeech.mockResolvedValue(Buffer.from("mp3data"));
    mockUploadBinaryToSupabase.mockResolvedValue("https://cdn.example.com/audio.mp3");
    mockLessonAudioUpdate.mockResolvedValue({ id: "audio-1", status: "GENERATED" });
    mockLogAudit.mockResolvedValue(undefined);
  });

  it("returns 403 when teacher does not own or teach the lesson", async () => {
    mockCurriculumContentFindFirst.mockResolvedValue({
      id: "lesson-1",
      contentId: "content-1",
      title: "Test",
      grade: 7,
      subject: "MATH",
      version: 1,
      payload: { body_standard: "A".repeat(200) },
      editedById: "other-teacher",
      scheduledWork: [{ class: { schoolId: "other-school", teacherId: "other-teacher" } }],
    });

    const { POST } = await import("@/app/api/teacher/lessons/[contentId]/regenerate-audio/route");
    const req = new Request("http://localhost/api/teacher/lessons/content-1/regenerate-audio", { method: "POST" });
    const res = await POST(req as any, { params: { contentId: "content-1" } });
    expect(res.status).toBe(403);
  });

  it("generates speech and upserts LessonAudio for authorized teacher", async () => {
    mockCurriculumContentFindFirst.mockResolvedValue({
      id: "lesson-1",
      contentId: "content-1",
      title: "Algebra Intro",
      grade: 7,
      subject: "MATH",
      version: 1,
      payload: { body_standard: "A".repeat(500), createdByUserId: "teacher-1" },
      schoolId: "school-1",
      teacherCreated: true,
      editedById: "teacher-1",
      scheduledWork: [],
    });

    const { POST } = await import("@/app/api/teacher/lessons/[contentId]/regenerate-audio/route");
    const req = new Request("http://localhost/api/teacher/lessons/content-1/regenerate-audio", { method: "POST" });
    const res = await POST(req as any, { params: { contentId: "content-1" } });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGenerateSpeech).toHaveBeenCalledTimes(1);
    expect(mockUploadBinaryToSupabase).toHaveBeenCalledTimes(1);
    expect(body.status).toBe("GENERATED");
    expect(body.audioUrl).toBe("https://cdn.example.com/audio.mp3");
  });

  it("writes nothing when the new audio fails, so the current audio keeps playing", async () => {
    mockCurriculumContentFindFirst.mockResolvedValue({ id: "lesson-1", contentId: "content-1", title: "T", grade: 7, subject: "MATH", version: 1, schoolId: "school-1", teacherCreated: true, payload: { body_standard: "A".repeat(500), createdByUserId: "teacher-1" } });
    mockGenerateSpeech.mockRejectedValue(new Error("down"));
    const { POST } = await import("@/app/api/teacher/lessons/[contentId]/regenerate-audio/route");
    const res = await POST(new Request("http://localhost/x", { method: "POST" }) as any, { params: { contentId: "content-1" } });
    expect(res.status).toBe(500); expect(mockLessonAudioUpsert).not.toHaveBeenCalled(); expect(mockLessonAudioUpdate).not.toHaveBeenCalled();
  });
});
