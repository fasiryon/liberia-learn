/** A school's own lessons are found only inside that school, by the index and by both direct searches alike. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ lessons: [] as any[], users: {} as Record<string, any>, removed: [] as any[], stored: [] as any[], sql: [] as Array<{ text: string; values: unknown[] }>, user: {} as any, failLookup: false, classes: [] as string[], assigned: [] as string[] }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedEmbedding: vi.fn(async () => ({ embedding: Array(1536).fill(0.1) })) }));
vi.mock("@/lib/ai/rag/policyCatalog", () => ({ listPolicySources: () => [], loadPolicySourceText: async () => "" }));
vi.mock("@/lib/db", () => {
  const ragChunk = { deleteMany: vi.fn(async ({ where }: any) => { h.removed.push(where); }), createMany: vi.fn(async ({ data }: any) => { h.stored.push(...data); }) };
  // The database hands back every row, as if its own filter did nothing: the shared rule alone must keep others out.
  const rows = () => h.lessons.map((l) => ({ id: l.id, contentId: l.contentId, title: l.id, content: "text", subject: l.subject, grade: l.grade, bm25Score: 0.5 }));
  return { prisma: {
    curriculumContent: {
      findUnique: async ({ where }: any) => h.lessons.find((l) => l.id === where.id) ?? null,
      findMany: async ({ where }: any) => { if (h.failLookup) throw new Error("lookup failed"); const ids = (where.id ?? where.AND[0].id).in; return h.lessons.filter((l) => ids.includes(l.id)); },
    },
    student: { findUnique: async () => ({ enrollments: h.classes.map((classId) => ({ classId, Class: { schoolId: h.user.schoolId } })) }) },
    scheduledWork: { findFirst: async () => null },
    teacherLessonAssignment: { findFirst: async ({ where }: any) => (h.assigned.some((key) => where.classId.in.some((c: string) => key === `${where.contentId}:${c}`)) ? { id: "a" } : null) },
    user: { findUnique: async ({ where }: any) => h.users[where.id] ?? null, findMany: async ({ where }: any) => where.id.in.map((id: string) => h.users[id]).filter(Boolean) },
    ragChunk, $transaction: async (run: any) => run({ ragChunk }), $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async (sql: any) => { h.sql.push({ text: sql.sql, values: sql.values }); return rows(); }),
    $queryRawUnsafe: vi.fn(async (text: string, ...values: unknown[]) => { h.sql.push({ text, values }); return rows(); }),
  } };
});

import { syncCurriculumContentRagChunks } from "@/lib/ai/rag/ragIngestionService";
import { sparseRetrieve } from "@/lib/ai/rag/sparseRetrieval";
import { GET as SEARCH } from "@/app/api/search/route";

const lesson = (id: string, over: any = {}, payload: any = {}) => ({
  id, contentId: `lesson-${id}`, grade: 5, subject: "MATH", status: "published", teacherCreated: true, schoolId: null,
  visibility: "class_only", versionId: null, curriculumVersion: null, provenance: null, ...over, payload: { title: id, body: "One half of a loaf. ".repeat(20), ...payload },
});
const COPY = { contentId: "fork-x-00000000" }, PLATFORM = { teacherCreated: false };

// name, lesson, who may find it: a school, "EVERY" school, or nobody
const CASES: Array<[string, any, string | null]> = [
  ["a school's own lesson", lesson("own", { schoolId: "s-1" }, { createdByUserId: "ann" }), "s-1"],
  ["a copy of a platform lesson", lesson("copy", { ...COPY, schoolId: "s-1" }), "s-1"],
  ["a copy of another school's lesson", lesson("copy2", { ...COPY, schoolId: "s-1" }, { createdByUserId: "bob" }), "s-1"],
  ["a lesson whose maker has since moved school", lesson("moved", { schoolId: "s-1" }, { createdByUserId: "bob" }), "s-1"],
  ["an older lesson with no school", lesson("old", {}, { createdByUserId: "ann" }), "s-1"],
  ["an older lesson with no school, not marked as a teacher's", lesson("oldUnmarked", PLATFORM, { createdByUserId: "ann" }), "s-1"],
  ["an older copy that names its copier", lesson("oldCopy", COPY, { createdByUserId: "bob", copiedByUserId: "ann" }), "s-1"],
  ["a platform lesson", lesson("platform", PLATFORM), "EVERY"],
  ["a platform administrator's lesson", lesson("admin", PLATFORM, { createdByUserId: "platform" }), "EVERY"],
  ["a platform lesson in the active version, approved", lesson("active", { ...PLATFORM, versionId: "v", curriculumVersion: { status: "ACTIVE" }, provenance: { lifecycleState: "APPROVED" } }), "EVERY"],
  ["a platform lesson in a draft version", lesson("draftVersion", { ...PLATFORM, versionId: "v", curriculumVersion: { status: "DRAFT" } }), null],
  ["a platform lesson not approved yet", lesson("unapproved", { ...PLATFORM, provenance: { lifecycleState: "DRAFT" } }), null],
  ["a lesson whose maker is gone", lesson("gone", {}, { createdByUserId: "nobody" }), null],
  ["a lesson whose maker has no school", lesson("lost", PLATFORM, { createdByUserId: "lost" }), null],
  ["a teacher's lesson that names nobody", lesson("unnamed"), null],
  ["an older copy that names only the first author", lesson("oldCopy2", COPY, { createdByUserId: "bob" }), null],
  ["an unmarked older copy that names nobody", lesson("oldCopy3", { ...COPY, ...PLATFORM }), null],
  ["a teacher's row that names a platform administrator", lesson("mixed", {}, { createdByUserId: "platform" }), null],
];

beforeEach(() => {
  h.removed = []; h.stored = []; h.sql = []; h.failLookup = false; h.classes = []; h.assigned = [];
  h.users = Object.fromEntries([["ann", "s-1", false], ["bob", "s-2", false], ["lost", null, false], ["platform", null, true]].map(([id, schoolId, isPlatformAdmin]) => [id, { id, schoolId, isPlatformAdmin }]));
});

const keyword = async (schoolId?: string | null) => (await sparseRetrieve("halves", { schoolId }, 10)).map((c) => c.sourceId);
const site = async (schoolId: string | null, role = "TEACHER") => {
  h.user = { id: "u", role, schoolId };
  return (await (await SEARCH({ url: "http://localhost/api/search?q=halves&types=lessons" } as any)).json()).lessons ?? [];
};

describe.each(CASES)("%s", (_name, record, audience) => {
  beforeEach(() => { h.lessons = [record]; });
  const found = (schoolId: string | null) => (audience === "EVERY" || (audience !== null && audience === schoolId) ? [record.contentId] : []);

  it("is indexed for the right school, or removed from the index", async () => {
    await syncCurriculumContentRagChunks(record.id);
    const scopes = [...new Set(h.stored.map((c) => `${c.scope}:${c.schoolId}`))];
    expect(scopes).toEqual(audience === null ? [] : [audience === "EVERY" ? "GLOBAL:null" : `SCHOOL:${audience}`]);
    expect(h.removed).toEqual([{ sourceType: "curriculum_content", sourceId: record.id }]);
  });

  it.each(["s-1", "s-2", null])("both direct searches agree for a person of school %s", async (schoolId) => {
    expect(await keyword(schoolId)).toEqual(found(schoolId));
    expect((await site(schoolId)).map((l: any) => l.contentId)).toEqual(found(schoolId));
  });
});

describe("the direct searches", () => {
  it("show a student with no school the platform lessons only", async () => {
    h.lessons = CASES.map(([, record]) => record);
    const platform = CASES.filter(([, , audience]) => audience === "EVERY").map(([, record]) => record.contentId);
    expect(await keyword(undefined)).toEqual(platform);
    expect((await site(null)).map((l: any) => l.contentId)).toEqual(platform);
    expect((await site(null, "STUDENT")).map((l: any) => l.contentId)).toEqual(platform);
  });

  it("still ask only for published lessons, and never for another school's", async () => {
    h.lessons = [];
    await keyword("s-1"); await site("s-1");
    const [a, b] = h.sql.map((q) => q.text.replace(/\s+/g, " "));
    expect(a).toContain(`"status" IN ('published', 'APPROVED')`);
    expect(b).toContain("status = 'published'");
    expect(a).toContain(`("schoolId" = ? OR "schoolId" IS NULL)`);
    expect(b).toContain(`("schoolId" = $2 OR "schoolId" IS NULL)`);
    expect(h.sql.every((q) => q.values.includes("s-1"))).toBe(true);
  });

  it("return the usual number of lessons, and no internal id", async () => {
    h.lessons = [...Array(12)].map((_, i) => lesson(`p${i}`, PLATFORM));
    expect(await keyword("s-1")).toHaveLength(10);
    const lessons = await site("s-1");
    expect(lessons).toHaveLength(10);
    expect(Object.keys(lessons[0]).sort()).toEqual(["contentId", "grade", "subject", "title"]);
  });

  it("find nothing when the check itself fails", async () => {
    h.lessons = [lesson("platform", PLATFORM)]; h.failLookup = true;
    expect(await keyword("s-1")).toEqual([]);
    expect(await site("s-1")).toEqual([]);
  });
});

/** A student's search shows only lessons that student could open; staff see their school's lessons as before. */
describe("what a student finds inside their own school", () => {
  const mine = (id: string, over: any = {}, payload: any = {}) => lesson(id, { schoolId: "s-1", ...over }, payload);
  const ids = async (role: string) => (await site("s-1", role)).map((l: any) => l.contentId.replace("lesson-", ""));

  it.each<[string, any, boolean]>([
    ["shared with the whole school", mine("a", { visibility: "school_wide" }), true],
    ["given to the student's class", mine("given"), true],
    ["given to another class", mine("elsewhere"), false],
    ["given to no class", mine("a"), false],
    ["for teachers only", mine("a", { visibility: "teacher_only" }), false],
    ["for teachers only, though given to the class", mine("given", { visibility: "teacher_only" }), false],
    ["marked for teachers inside", mine("a", { visibility: "school_wide" }, { audience: "teacher" }), false],
    ["hidden inside", mine("a", { visibility: "school_wide" }, { teacherOnly: true }), false],
    ["not approved", mine("a", { visibility: "school_wide", provenance: { lifecycleState: "DRAFT" } }), false],
    ["a platform lesson", lesson("a", PLATFORM), true],
    ["a platform lesson for teachers only", lesson("a", { ...PLATFORM, visibility: "teacher_only" }), false],
  ])("%s", async (_name, record, shown) => {
    h.lessons = [record]; h.classes = ["c-1"]; h.assigned = ["lesson-given:c-1", "lesson-elsewhere:c-2"];
    expect(await ids("STUDENT")).toEqual(shown ? [record.id] : []);
    expect(await ids("TEACHER")).toEqual([record.id]);
  });

  it.each(["DISTRICT_ADMIN", "MOE_OFFICIAL", "MOE_SUPER_ADMIN", "MOE_DISTRICT_ADMIN", "SOMETHING_NEW"])("%s has no rule here and is refused", async (role) => {
    h.user = { id: "x", role, schoolId: "s-1" };
    const res = await SEARCH({ url: "http://localhost/api/search?q=fractions&types=lessons,events,assignments" } as any);
    expect(res.status).toBe(403);
  });

  it("a guardian finds platform lessons a learner may see, and none of the school's own", async () => {
    h.lessons = [mine("wide", { visibility: "school_wide" }), mine("given"), lesson("old", PLATFORM, { createdByUserId: "ann" }),
      lesson("teachers", { ...PLATFORM, visibility: "teacher_only" }), lesson("platform", PLATFORM)];
    h.classes = ["c-1"]; h.assigned = ["lesson-given:c-1"];
    expect(await ids("GUARDIAN")).toEqual(["platform"]);
    expect(await ids("TEACHER")).toEqual(["wide", "given", "old", "teachers", "platform"]);
  });

  it("hidden lessons do not use up the student's ten results", async () => {
    h.lessons = [...[...Array(10)].map((_, i) => mine(`x${i}`, { visibility: "teacher_only" })), mine("open", { visibility: "school_wide" })];
    expect(await ids("STUDENT")).toEqual(["open"]);
  });
});
