/** A school's own lessons are found only inside that school. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ lesson: {} as any, users: {} as Record<string, any>, removed: [] as any[], stored: [] as any[], sql: [] as Array<{ text: string; values: unknown[] }>, user: {} as any }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedEmbedding: vi.fn(async () => ({ embedding: [0.1] })) }));
vi.mock("@/lib/ai/rag/policyCatalog", () => ({ listPolicySources: () => [], loadPolicySourceText: async () => "" }));
vi.mock("@/lib/db", () => {
  const ragChunk = { deleteMany: vi.fn(async ({ where }: any) => { h.removed.push(where); }), createMany: vi.fn(async ({ data }: any) => { h.stored.push(...data); }) };
  return { prisma: {
    curriculumContent: { findUnique: async () => h.lesson }, user: { findUnique: async ({ where }: any) => h.users[where.id] ?? null },
    ragChunk, $transaction: async (run: any) => run({ ragChunk }), $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async (sql: any) => { h.sql.push({ text: sql.sql, values: sql.values }); return []; }),
    $queryRawUnsafe: vi.fn(async (text: string, ...values: unknown[]) => { h.sql.push({ text, values }); return []; }),
  } };
});

import { syncCurriculumContentRagChunks } from "@/lib/ai/rag/ragIngestionService";
import { sparseRetrieve } from "@/lib/ai/rag/sparseRetrieval";
import { GET as SEARCH } from "@/app/api/search/route";

const lesson = (over: any = {}, payload: any = {}) => ({ id: "l", contentId: "teacher-c-1", grade: 5, subject: "MATH", status: "published", teacherCreated: true, schoolId: null, ...over, payload: { title: "Halves", body: "One half of a loaf. ".repeat(20), ...payload } });
beforeEach(() => {
  h.removed = []; h.stored = []; h.sql = [];
  h.users = { ann: { schoolId: "s-1", isPlatformAdmin: false }, bob: { schoolId: "s-2", isPlatformAdmin: false }, lost: { schoolId: null, isPlatformAdmin: false }, platform: { schoolId: null, isPlatformAdmin: true } };
});

describe("who may find an indexed lesson", () => {
  const scopes = async (record: any) => { h.lesson = record; await syncCurriculumContentRagChunks("l"); return [...new Set(h.stored.map((c) => `${c.scope}:${c.schoolId}`))]; };

  it.each([
    ["a copy of a platform lesson stays in the copier's school", lesson({ schoolId: "s-1", contentId: "fork-x-00000000" }), ["SCHOOL:s-1"]],
    ["a copy of another school's lesson stays in the copier's school", lesson({ schoolId: "s-1", contentId: "fork-x-00000000" }, { createdByUserId: "bob" }), ["SCHOOL:s-1"]],
    ["the lesson's school wins over its maker's present school", lesson({ schoolId: "s-1" }, { createdByUserId: "bob" }), ["SCHOOL:s-1"]],
    ["an older lesson with no school uses its maker's school", lesson({}, { createdByUserId: "ann" }), ["SCHOOL:s-1"]],
    ["an older copy uses the copier, not the first author", lesson({ contentId: "fork-x-00000000" }, { createdByUserId: "bob", copiedByUserId: "ann" }), ["SCHOOL:s-1"]],
    ["a platform lesson is for every school", lesson({ teacherCreated: false }), ["GLOBAL:null"]],
    ["a platform administrator's lesson is for every school", lesson({ teacherCreated: false }, { createdByUserId: "platform" }), ["GLOBAL:null"]],
  ])("%s", async (_name, record, expected) => { expect(await scopes(record)).toEqual(expected); });

  it.each([
    ["the maker is gone", lesson({}, { createdByUserId: "nobody" })],
    ["the maker has no school", lesson({}, { createdByUserId: "lost" })],
    ["the maker has no school, on a row not marked as a teacher's", lesson({ teacherCreated: false }, { createdByUserId: "lost" })],
    ["a teacher's lesson names nobody", lesson()],
    ["an older copy names only the first author", lesson({ contentId: "fork-x-00000000" }, { createdByUserId: "bob" })],
    ["a teacher's row names a platform administrator", lesson({}, { createdByUserId: "platform" })],
  ])("is not indexed, and any old entry is removed, when %s", async (_name, record) => {
    expect(await scopes(record)).toEqual([]);
    expect(h.removed).toEqual([{ sourceType: "curriculum_content", sourceId: "l" }]);
  });
});

describe("searching lessons directly", () => {
  const flat = () => h.sql[0].text.replace(/\s+/g, " ");
  const RULE = (value: string) => `AND ("schoolId" = ${value} OR ("schoolId" IS NULL AND "teacherCreated" = false))`;

  it("the tutor's keyword search asks only for platform lessons and the student's school", async () => {
    await sparseRetrieve("halves", { schoolId: "s-1" }, 10);
    expect(flat()).toContain(RULE("?"));
    expect(h.sql[0].values).toContain("s-1");
  });

  it("without a school it asks for platform lessons only", async () => {
    await sparseRetrieve("halves", {}, 10);
    expect(flat()).toContain(RULE("?"));
    expect(h.sql[0].values).toContain(null);
  });

  it.each(["s-1", null])("site search follows the same rule: school %s", async (schoolId) => {
    h.user = { id: "u", role: "STUDENT", schoolId };
    await SEARCH({ url: "http://localhost/api/search?q=halves&types=lessons" } as any);
    expect(flat()).toContain(RULE("$2"));
    expect(h.sql[0].values[1]).toBe(schoolId);
  });
});
