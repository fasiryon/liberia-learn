/** Which lessons a teacher may change, read the history of, copy and assign. One rule: lib/teacher/lessonAccess.ts. */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "cmteacher0000aaaaaaaa", OTHER = "cmteacher0000bbbbbbbb";
const h = vi.hoisted(() => ({ user: {} as any, lessons: [] as any[], shares: [] as any[], updated: [] as any[], created: [] as any[], assigned: [] as any[], speech: 0 }));
const CLASSES = [
  { id: "mine", schoolId: "s-1", teacherId: "cmteacher0000aaaaaaaa" }, { id: "colleague", schoolId: "s-1", teacherId: "cmteacher0000bbbbbbbb" },
  { id: "abroad", schoolId: "s-2", teacherId: "cmteacher0000aaaaaaaa" },
];
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => h.user) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/elevenlabs", () => ({ generateSpeech: vi.fn(async () => { h.speech += 1; throw new Error("paid call"); }), estimateElevenLabsCostUsd: () => 0 }));
vi.mock("@/lib/curriculum/mutations/repository", () => ({
  provenanceWritersEnabled: () => false,
  ensureCurriculumProvenance: vi.fn(),
  updateCurriculumContent: vi.fn(async (where: any, data: any) => { h.updated.push({ where, data }); return { content: { id: "x", contentId: "x", editReviewStatus: null } }; }),
  createCurriculumContent: vi.fn(async (data: any) => { h.created.push(data); return { content: { id: "new", contentId: data.contentId } }; }),
}));
vi.mock("@/lib/db", () => {
  const lesson = async ({ where }: any) => h.lessons.find((l) => (where.OR ?? [where]).some((w: any) => (w.id && w.id === l.id) || (w.contentId && w.contentId === l.contentId))) ?? null;
  return { prisma: {
    curriculumContent: { findUnique: lesson, findFirst: lesson },
    lessonVersion: { create: vi.fn(), findMany: vi.fn(async () => []), deleteMany: vi.fn() },
    lessonShare: {
      findUnique: async ({ where: { lessonId_schoolId: k } }: any) => h.shares.find((s) => s.lessonId === k.lessonId && s.schoolId === k.schoolId) ?? null,
      upsert: async () => ({ id: "share" }), deleteMany: async () => ({ count: 1 }),
    },
    class: {
      findUnique: async ({ where }: any) => CLASSES.find((c) => c.id === where.id) ?? null,
      findFirst: async ({ where }: any) => CLASSES.find((c) =>
        (!where.id || (where.id.in ? where.id.in.includes(c.id) : where.id === c.id)) && (!where.teacherId || where.teacherId === c.teacherId) && (!where.schoolId || where.schoolId === c.schoolId) &&
        (!where.scheduledWork || h.lessons.some((l) => l.contentId === where.scheduledWork.some.contentId && l.scheduledWork.some((s: any) => s.classId === c.id)))) ?? null,
    },
    teacherLessonAssignment: { create: async ({ data }: any) => { h.assigned.push(data); return data; } },
  } };
});

import { PATCH } from "@/app/api/teacher/lessons/[contentId]/route";
import { GET as VERSIONS } from "@/app/api/teacher/lessons/[contentId]/versions/route";
import { GET as DETAIL } from "@/app/api/teacher/lessons/[contentId]/detail/route";
import { POST as FORK } from "@/app/api/teacher/lessons/[contentId]/fork/route";
import { POST as ASSIGN } from "@/app/api/teacher/lessons/[contentId]/assign/route";
import { POST as SHARE } from "@/app/api/teacher/lessons/[contentId]/share/route";
import { POST as AUDIO } from "@/app/api/teacher/lessons/[contentId]/regenerate-audio/route";

const row = (id: string, over: any = {}) => ({
  id, contentId: over.contentId ?? `teacher-mine-${id}-1`, title: id, grade: 5, subject: "MATH", version: "1", payload: { body: "text", createdByUserId: ME },
  schoolId: "s-1", teacherCreated: true, editedById: ME, editReviewStatus: "APPROVED", lessonVersion: 1, visibility: "class_only", learningObjectives: [],
  scheduledWork: [{ classId: "mine", class: { schoolId: "s-1", teacherId: ME } }], ...over,
});
const call = (route: any, id: string, body?: object, method = "POST") =>
  route(new NextRequest("http://localhost/x", method === "GET" ? { method } : { method, body: JSON.stringify(body ?? {}) }), { params: { contentId: id } });
const edit = (id: string) => call(PATCH, id, { bodyHtml: "changed" }, "PATCH");

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: ME, role: "TEACHER", schoolId: "s-1" };
  h.updated = []; h.created = []; h.assigned = []; h.shares = []; h.speech = 0;
  h.lessons = [
    row("own"),
    row("ownCopy", { contentId: "fork-aaaaaaaa-0123abcd", payload: { body: "t", createdByUserId: OTHER } }),
    // An edit writes editedById, so these two name this teacher although someone else made the lesson.
    row("platform", { contentId: "g5-math-1", schoolId: null, teacherCreated: false, payload: { body: "t" } }),
    row("colleague", { payload: { body: "t", createdByUserId: OTHER } }),
    row("colleagueCopy", { contentId: "fork-bbbbbbbb-0123abcd" }),
    // Same last eight characters, another person; and a copy whose two records disagree.
    row("lookalike", { contentId: "fork-aaaaaaaa-1123abcd", payload: { body: "t", copiedByUserId: "cmsomeoneelse0aaaaaaaa" } }),
    row("disagrees", { contentId: "fork-bbbbbbbb-1123abcd", payload: { body: "t", copiedByUserId: ME } }),
    row("newCopy", { contentId: "fork-aaaaaaaa-2123abcd", payload: { body: "t", createdByUserId: OTHER, copiedByUserId: ME } }),
    row("imported", { contentId: "import-math-g5-unit-1-abcdef01", payload: { body: "t", source: { importedByUserId: ME } } }),
    row("abroad", { schoolId: "s-2" }),
    row("noSchool", { schoolId: null }),
  ];
});

describe("changing a lesson in place", () => {
  it.each(["own", "ownCopy", "newCopy"])("allows the teacher's own lesson: %s", async (id) => {
    expect((await edit(id)).status).toBe(200);
    expect(h.updated).toHaveLength(1);
  });

  it.each(["platform", "colleague", "colleagueCopy", "noSchool", "lookalike", "disagrees", "imported"])("refuses, offers a copy and changes nothing: %s", async (id) => {
    const res = await edit(id);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "MAKE_A_COPY", error: expect.stringMatching(/make your own copy/i) });
    expect(h.updated).toEqual([]);
  });

  it("answers for another school's lesson exactly as for a missing one", async () => {
    const [foreign, missing] = [await edit("abroad"), await edit("nothing")];
    expect([foreign.status, await foreign.json()]).toEqual([missing.status, await missing.json()]);
    expect(foreign.status).toBe(404);
    expect(h.updated).toEqual([]);
  });

  it.each(["own", "newCopy"])("an edit, or a restored version, cannot change who made it: %s", async (id) => {
    const before = h.lessons.find((l) => l.id === id).payload;
    const res = await call(PATCH, id, { bodyHtml: "restored", createdByUserId: OTHER, copiedByUserId: OTHER, payload: { createdByUserId: OTHER, copiedByUserId: OTHER }, schoolId: "s-2", teacherCreated: false, contentId: "fork-bbbbbbbb-9999abcd" }, "PATCH");
    expect(res.status).toBe(200);
    expect(h.updated[0].data.payload).toEqual({ ...before, body: "restored" });
    for (const key of ["schoolId", "teacherCreated", "contentId"]) expect(h.updated[0].data).not.toHaveProperty(key);
  });

  it("refuses a teacher with no school, even for a lesson with no school", async () => {
    h.user = { id: ME, role: "TEACHER", schoolId: null };
    for (const id of ["own", "noSchool", "platform"]) expect((await edit(id)).status).not.toBe(200);
    expect(h.updated).toEqual([]);
  });
});

describe("the same rule everywhere", () => {
  it.each(["platform", "colleague", "colleagueCopy", "noSchool", "lookalike", "disagrees", "imported", "abroad"])("history, sharing and paid audio are refused: %s", async (id) => {
    expect((await call(VERSIONS, id, undefined, "GET")).status).not.toBe(200);
    expect((await call(SHARE, id, { schoolId: "s-2" })).status).not.toBe(200);
    expect([403, 404]).toContain((await call(AUDIO, id)).status);
    expect(h.speech).toBe(0);
  });

  it("history is open for the teacher's own lesson", async () => {
    expect((await call(VERSIONS, "own", undefined, "GET")).status).toBe(200);
  });

  it("a teacher who teaches a shared lesson can read it, and is told it cannot be edited", async () => {
    const res = await call(DETAIL, "platform", undefined, "GET");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ canEdit: false });
    expect(await (await call(DETAIL, "own", undefined, "GET")).json()).toMatchObject({ canEdit: true });
  });

  it("finds the teacher's class wherever it stands among the classes using the lesson", async () => {
    h.lessons.find((l) => l.id === "platform").scheduledWork = [{ classId: "colleague" }, { classId: "mine" }];
    expect((await call(DETAIL, "platform", undefined, "GET")).status).toBe(200);
    h.lessons.find((l) => l.id === "platform").scheduledWork = [{ classId: "colleague" }];
    expect((await call(DETAIL, "platform", undefined, "GET")).status).not.toBe(200);
  });
});

describe("copying a lesson", () => {
  const source = (id: string) => h.lessons.find((l) => l.id === id).contentId;
  it.each(["platform", "colleague", "noSchool"])("makes a copy in the teacher's own school: %s", async (id) => {
    expect((await call(FORK, source(id))).status).toBe(200);
    expect(h.created[0]).toMatchObject({ schoolId: "s-1", teacherCreated: true });
    expect(h.created[0].contentId).toMatch(/^fork-aaaaaaaa-/);
    const original = h.lessons.find((l) => l.id === id).payload;
    expect(h.created[0].payload).toEqual({ ...original, copiedByUserId: ME });
  });

  it("counts a colleague's lesson as theirs even when this teacher edited it last", async () => {
    await call(FORK, source("colleague"));
    expect(h.created[0]).toMatchObject({ lessonVersion: 1, parentLessonId: null, derivedFromContentId: source("colleague") });
    await call(FORK, source("own"));
    expect(h.created[1]).toMatchObject({ lessonVersion: 2, parentLessonId: "own", derivedFromContentId: null });
  });

  it("refuses another school's lesson unless it was shared with this school", async () => {
    expect((await call(FORK, source("abroad").replace("abroad", "gone"))).status).toBe(404);
    h.lessons.find((l) => l.id === "abroad").payload.createdByUserId = OTHER;
    expect((await call(FORK, source("abroad"))).status).toBe(404);
    expect(h.created).toEqual([]);
    h.shares = [{ lessonId: "abroad", schoolId: "s-1" }];
    expect((await call(FORK, source("abroad"))).status).toBe(200);
  });

  it("refuses a teacher with no school", async () => {
    h.user = { id: ME, role: "TEACHER", schoolId: null };
    expect((await call(FORK, source("platform"))).status).toBe(403);
    expect(h.created).toEqual([]);
  });
});

describe("assigning a lesson to a class", () => {
  const assign = (lessonId: string, classId: string) => call(ASSIGN, h.lessons.find((l) => l.id === lessonId).contentId, { classId });
  it("allows a class this teacher teaches", async () => {
    expect((await assign("platform", "mine")).status).toBe(200);
    expect(h.assigned).toHaveLength(1);
  });

  it.each(["colleague", "abroad", "none"])("refuses, with one answer, a class that is not theirs in this school: %s", async (classId) => {
    const res = await assign("platform", classId);
    expect([res.status, await res.json()]).toEqual([403, { error: "class_not_in_school" }]);
    expect(h.assigned).toEqual([]);
  });

  it("refuses when the teacher has no school", async () => {
    h.user = { id: ME, role: "TEACHER", schoolId: null };
    expect((await assign("platform", "abroad")).status).toBe(403);
    expect(h.assigned).toEqual([]);
  });

  it("refuses another school's lesson as if it did not exist", async () => {
    h.lessons.find((l) => l.id === "abroad").payload.createdByUserId = OTHER;
    expect((await assign("abroad", "mine")).status).toBe(404);
    expect(h.assigned).toEqual([]);
  });
});
