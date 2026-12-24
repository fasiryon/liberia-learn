// The person who made a lesson never approves it, in any later step.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ payload: {} as any, author: null as string | null, written: [] as any[] }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: async () => {}, logAuditRequiredWithId: async () => ({ id: "a1" }), logAudit: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/curriculum/mutations/repository", () => ({
  provenanceWritersEnabled: () => process.env.P2A_PROVENANCE_WRITERS_DISABLED === "false",
  lockAndReadCurriculumContent: async () => ({ id: "row1", contentId: "c1", payload: m.payload }),
  updateCurriculumGovernanceProjection: async (_tx: any, _id: string, projection: any) => { m.written.push(projection); },
  ensureCurriculumProvenance: async () => ({ provenance: { id: "p1" } }),
  assertNativeWriteHasRevisionAuthority: () => {}, assertExistingNativeRowFrozenWithoutRevisions: () => {},
}));
import { appendCurriculumGovernanceEventInTransaction as append } from "@/lib/curriculum/mutations/governanceWriter";
const tx: any = {
  curriculumProvenance: { findUnique: async () => ({ provenanceCompleteness: "VERIFIED" }), findUniqueOrThrow: async () => ({ id: "p1", currentRevisionId: "r1", provenanceCompleteness: "VERIFIED" }), update: async () => ({}) },
  curriculumContentRevision: {
    findFirst: async () => ({ id: "r1", provenanceId: "p1", sequence: 1, authorUserId: m.author, snapshotSchemaVersion: 1 }),
    findMany: async () => [{ authorUserId: m.author, contentSnapshot: { title: "Rivers" }, revisionKind: "CONTENT" }],
  },
};
const approve = (extra: any = {}) => append(tx, { contentId: "c1", eventType: "APPROVED", actorType: "USER", actorUserId: "maker", approvalBasis: "HUMAN_REVIEW", reviewAuthority: "PLATFORM", reviewerQualificationRef: "x", reviewerQualificationSnapshot: { a: 1 }, ...extra } as any);
beforeEach(() => { m.payload = { createdByUserId: "maker" }; m.author = null; m.written = []; vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());
const REFUSED = { status: 403 };

describe("the maker", () => {
  it.each([["made", { createdByUserId: "maker" }], ["copied", { copiedByUserId: "maker" }], ["upgraded", { metadata: { eliteUpgrade: { upgradedByUserId: "maker" } } }], ["imported", { metadata: { importedByUserId: "maker" } }]])("is refused for a lesson they %s, and nothing is written", async (_how, payload) => {
    m.payload = payload; await expect(approve()).rejects.toMatchObject(REFUSED); expect(m.written).toEqual([]);
  });
  it.each(["REAPPROVED", "REINSTATED"])("is refused when the step is called %s", async (eventType) => { await expect(approve({ eventType })).rejects.toMatchObject(REFUSED); });
  it.each(["SCHOOL_POLICY", "ROLE_POLICY"])("cannot get round it by naming the reason %s", async (approvalBasis) => { await expect(approve({ approvalBasis })).rejects.toMatchObject(REFUSED); });
  it("is refused from the revision's author when full records are on", async () => {
    vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "false"); m.payload = {}; m.author = "maker";
    await expect(approve()).rejects.toMatchObject(REFUSED); expect(m.written).toEqual([]);
  });
});
it("someone else may approve it", async () => { await approve({ actorUserId: "reviewer" }); expect(m.written).toHaveLength(1); });
it("the maker may still send it for review", async () => { await approve({ eventType: "SUBMITTED", approvalBasis: null, reviewAuthority: null }); expect(m.written).toHaveLength(1); });
it("a school's own setting for its teachers' lessons is unchanged", async () => { await approve({ approvalBasis: "SCHOOL_POLICY", reviewAuthority: "SCHOOL", schoolSettingPublishesOwn: true }); expect(m.written).toHaveLength(1); });
describe("where a refusal is shown", () => {
  it("the lesson steps route answers 403 in plain words", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth", () => ({ requireUser: async () => ({ id: "maker", role: "ADMIN", schoolId: "s1" }) }));
    vi.doMock("@/lib/permissions", () => ({ assertPermission: () => {}, PERMISSIONS: { CURRICULUM_APPROVE: "x" } }));
    vi.doMock("@/lib/curriculum/review/legacyAdapter", () => ({ enforceLegacyReviewAdapter: async () => {} }));
    vi.doMock("@/lib/db", () => ({ prisma: { curriculumContent: { findFirst: async () => ({ id: "row1" }) }, $transaction: (run: any) => run(tx) } }));
    const { POST } = await import("@/app/api/admin/curriculum/[contentId]/governance/route");
    const response = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ eventType: "APPROVED", approvalBasis: "HUMAN_REVIEW", idempotencyKey: "k" }) }), { params: { contentId: "c1" } });
    expect(response.status).toBe(403); expect((await response.json()).error).toBe("Someone else has to approve a lesson that you made.");
  });
});
