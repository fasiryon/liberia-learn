// Every kind of approval refuses a lesson with an impossible shape; every other step still works.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ payload: {} as any, written: [] as any[] }));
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
const revision = { id: "r1", provenanceId: "p1", sequence: 1, authorUserId: "writer", snapshotSchemaVersion: 1 };
const tx: any = {
  curriculumProvenance: { findUnique: async () => ({ provenanceCompleteness: "VERIFIED" }), findUniqueOrThrow: async () => ({ id: "p1", currentRevisionId: "r1", provenanceCompleteness: "VERIFIED" }) },
  curriculumContentRevision: { findFirst: async () => revision, findMany: async () => [{ authorUserId: "writer", contentSnapshot: { title: "Area" }, revisionKind: "CONTENT" }] },
};
const step = (extra: any = {}) => append(tx, { contentId: "c1", eventType: "APPROVED", actorType: "USER", actorUserId: "reviewer", approvalBasis: "HUMAN_REVIEW", reviewAuthority: "PLATFORM", reviewerQualificationRef: "x", reviewerQualificationSnapshot: { a: 1 }, ...extra } as any);
const lesson = (height: number) => ({ assessment: { problemSets: [{ studentPrompt: `A triangle has a base of 10 m, a height of ${height} m, and sides of 6 m, 8 m and 10 m. Find its area.` }] } });
beforeEach(() => { m.payload = lesson(6); m.written = []; vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());
const REFUSED = { status: 422, code: "lesson_shape_faults" };

describe("a lesson with an impossible triangle", () => {
  it.each(["APPROVED", "REAPPROVED", "REINSTATED"])("is refused at %s and nothing is written", async (eventType) => {
    await expect(step({ eventType })).rejects.toMatchObject(REFUSED); expect(m.written).toEqual([]);
  });
  it.each([
    ["a school setting", { approvalBasis: "SCHOOL_POLICY", reviewAuthority: "SCHOOL", schoolSettingPublishesOwn: true }],
    ["a program", { actorType: "SYSTEM", actorUserId: null, actorLabel: "triage", approvalBasis: "AUTOMATED_RISK_POLICY" }],
  ])("is refused when %s approves", async (_who, extra) => { await expect(step(extra)).rejects.toMatchObject(REFUSED); expect(m.written).toEqual([]); });
  it("is refused with full records on", async () => { vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "false"); await expect(step()).rejects.toMatchObject(REFUSED); });
  it.each([["SUBMITTED", {}], ["REJECTED", { reason: "height" }]])("may still be %s", async (eventType, extra) => {
    await step({ eventType, approvalBasis: null, reviewAuthority: null, ...extra }); expect(m.written).toHaveLength(1);
  });
});
it("is approved once the height is right", async () => { m.payload = lesson(4.8); await step(); expect(m.written).toHaveLength(1); });
