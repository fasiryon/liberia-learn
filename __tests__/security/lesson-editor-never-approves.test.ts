// Whoever last changed what a lesson says never approves that version. The real writers run here on a small in-memory store.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const store = vi.hoisted(() => ({ row: null as any, revisions: [] as any[], provenance: null as any }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {}, logAuditRequired: async () => {}, logAuditRequiredWithId: async () => ({ id: "a1" }) }));
vi.mock("@/lib/db", () => {
  const copy = (value: any) => structuredClone(value);
  const tx: any = {
    $queryRaw: async () => [],
    curriculumContent: {
      findUnique: async () => copy(store.row), findUniqueOrThrow: async () => copy(store.row),
      create: async ({ data }: any) => copy((store.row = { ...data, id: "row1" })),
      update: async ({ data }: any) => copy((store.row = { ...store.row, ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) })),
    },
    curriculumProvenance: {
      findUnique: async () => store.provenance && { ...store.provenance, currentRevision: store.revisions.at(-1) ?? null },
      findUniqueOrThrow: async () => ({ ...store.provenance, currentRevision: store.revisions.at(-1) ?? null }),
      create: async ({ data }: any) => (store.provenance = { id: "p1", ...data }),
      update: async ({ data }: any) => (store.provenance = { ...store.provenance, ...data }),
    },
    curriculumContentRevision: {
      findUnique: async () => null,
      findFirst: async () => copy(store.revisions.at(-1)),
      findMany: async () => copy([...store.revisions].reverse()),
      create: async ({ data }: any) => { const made = copy({ ...data, id: `r${store.revisions.length + 1}` }); store.revisions.push(made); return made; },
    },
    curriculumGovernanceEvent: { findUnique: async () => null, findFirst: async () => null, create: async ({ data }: any) => ({ id: "e1", ...data }) },
  };
  return { prisma: { ...tx, $transaction: (run: any) => run(tx) } };
});
import { createCurriculumContent, updateCurriculumContent } from "@/lib/curriculum/mutations/repository";
import { appendCurriculumGovernanceEvent } from "@/lib/curriculum/mutations/governanceWriter";

const by = (actorUserId: string | null, revisionKind = "HUMAN_EDIT") => ({ actorUserId, revisionKind, originKind: "HUMAN_AUTHORED", auditAction: "test", requestedCompleteness: "VERIFIED" }) as any;
const approve = (actorUserId: string, extra: any = {}) => appendCurriculumGovernanceEvent({ contentId: "c1", eventType: "APPROVED", actorType: "USER", actorUserId, approvalBasis: "HUMAN_REVIEW", reviewAuthority: "PLATFORM", reviewerQualificationRef: "x", reviewerQualificationSnapshot: { a: 1 }, ...extra });
const change = (data: any, actor: string | null, kind?: string) => updateCurriculumContent({ contentId: "c1" }, data, by(actor, kind));
const REFUSED = { status: 403, message: "Someone else has to approve a lesson that you changed." };
const payload = () => store.row.payload;
/** What each path in the app writes. */
const EDITS: Array<[string, () => any, string]> = [
  ["a teacher's edit of the words", () => ({ payload: { ...payload(), body: "New words" }, editedById: "editor" }), "HUMAN_EDIT"],
  ["a teacher's edit of the title", () => ({ title: "New", payload: { ...payload(), title: "New" }, editedById: "editor" }), "HUMAN_EDIT"],
  ["a teacher's edit of the objectives", () => ({ learningObjectives: ["New"], payload: payload(), editedById: "editor" }), "HUMAN_EDIT"],
  ["a teacher saving the whole lesson again", () => ({ title: "T", payload: { title: "T", body: "All new" }, editedById: "editor" }), "HUMAN_EDIT"],
  ["a new picture by hand", () => ({ heroImageUrl: "https://x/new.png", heroImageMeta: { alt: "x" } }), "HUMAN_EDIT"],
  ["a picture made again", () => ({ heroImageUrl: "https://x/made.png", inlineIllustrations: [{ position: 1, url: "u" }] }), "DETERMINISTIC_ENRICHMENT"],
  ["a lesson written again on request", () => ({ title: "T", status: "DRAFT", payload: { title: "T", lessonContent: "Written again" } }), "AI_REGENERATION"],
];

describe.each([["off", "true"], ["on", "false"]])("with revision records %s", (_name, disabled) => {
  beforeEach(async () => {
    vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", disabled);
    Object.assign(store, { row: null, revisions: [], provenance: null });
    await createCurriculumContent({ contentId: "c1", title: "T", grade: 7, subject: "MATH", contentType: "lesson", status: "draft", version: "1", payload: { title: "T", body: "First words", createdByUserId: "maker" } }, by("maker", "HUMAN_CREATE"));
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(EDITS)("%s: that person is refused, and somebody else may approve", async (_path, data, kind) => {
    await change(data(), "editor", kind);
    const before = structuredClone(store.row);
    await expect(approve("editor")).rejects.toMatchObject(REFUSED);
    expect(store.row).toEqual(before);
    await approve("reviewer"); expect(store.row.status).toBe("published");
  });
  it("the earlier editor may approve once somebody else has changed it, and the later one may not", async () => {
    await change({ payload: { ...payload(), body: "One" } }, "editor"); await change({ payload: { ...payload(), body: "Two" } }, "second");
    await expect(approve("second")).rejects.toMatchObject(REFUSED); await approve("editor");
  });
  it.each<[string, () => any, string]>([["its place in a unit", () => ({ unitId: "u1", orderInUnit: 2, lessonType: "core" }), "METADATA_CHANGE"], ["its standards labels", () => ({ moeAlignments: [{ code: "M1" }] }), "ALIGNMENT_CHANGE"], ["sending it for review again", () => ({ payload: payload(), editReviewStatus: "PENDING" }), "HUMAN_EDIT"]])("%s is not an edit", async (_what, data, kind) => {
    await change({ payload: { ...payload(), body: "Edited" } }, "editor"); await change(data(), "organiser", kind);
    await expect(approve("editor")).rejects.toMatchObject(REFUSED); await approve("organiser");
  });
  it("a program's own change does not free the last person", async () => {
    await change({ payload: { ...payload(), body: "Edited" } }, "editor"); await change({ moeAlignments: [] }, null, "ALIGNMENT_CHANGE");
    await expect(approve("editor")).rejects.toMatchObject(REFUSED);
  });
  it("the maker is still refused after somebody else changed it, whatever the new text carries", async () => {
    await change({ payload: { ...payload(), body: "Edited" } }, "editor"); await expect(approve("maker")).rejects.toMatchObject({ status: 403 });
    await change({ payload: { body: "Nothing kept" } }, "editor"); await expect(approve("maker")).rejects.toMatchObject({ status: 403 });
    await change({ payload: { body: "Nothing kept, again" } }, "second"); await expect(approve("maker")).rejects.toMatchObject({ status: 403 });
    await approve("reviewer");
  });
  it("the maker is still refused when the new text names another maker, and is not put back as its owner", async () => {
    await change({ payload: { body: "Written again", createdByUserId: "second" } }, "second");
    expect(payload().createdByUserId).toBe("second");
    for (const person of ["maker", "second"]) await expect(approve(person)).rejects.toMatchObject({ status: 403 });
    await approve("reviewer");
  });
  it("an older lesson goes by the editor already on it", async () => {
    Object.assign(store, { row: { ...store.row, payload: { body: "Old" }, editedById: "editor" }, revisions: [], provenance: null });
    await expect(approve("editor")).rejects.toMatchObject(REFUSED);
  });
});
it("with records off, a maker named deeper in the lesson is kept too", async () => {
  vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "true");
  Object.assign(store, { row: { id: "row1", contentId: "c1", title: "T", grade: 7, subject: "MATH", payload: { body: "One", metadata: { importedByUserId: "importer" } } }, revisions: [], provenance: null });
  await change({ payload: { body: "New" } }, "editor");
  await expect(approve("importer")).rejects.toMatchObject({ status: 403 }); await approve("reviewer");
  vi.unstubAllEnvs();
});
it("sending a lesson for review again does not make that teacher its editor", () => {
  expect(readFileSync("app/api/teacher/lessons/[contentId]/route.ts", "utf8")).toMatch(/learningObjectives\) !== undefined \? \{ editedById: user\.id/);
});
