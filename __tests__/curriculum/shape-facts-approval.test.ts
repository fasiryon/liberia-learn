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
const IN_WORDS = [
  ["a height to find from a given area", "A trapezoid has parallel sides 6 cm and 10 cm. Its area is 32 square cm. Find the height.", true],
  ["a perimeter that cannot be found", "A trapezoid has bases 6 cm and 10 cm and height 4 cm. Find the area and perimeter.", false],
  ["a second triangle that cannot exist", "A triangle has sides 3 cm, 4 cm and 5 cm. A second triangle has sides 1 cm, 2 cm and 4 cm.", false],
  ["rulers that are not sides of the trapezoid", "A trapezoid has bases 6 cm and 10 cm. A pupil has a 15 cm ruler and a 20 cm ruler. Find the area and perimeter.", false],
  ["two legs that cannot meet the bases", "A trapezoid has bases 6 cm and 10 cm and legs 3 cm and 9 cm. Find the area.", false],
  ["legs shorter than the height", "A trapezoid has bases 6 cm and 10 cm, legs of 3 cm each and a height of 5 cm. Find the area.", false],
  ["bases and legs that close", "A trapezoid has bases 6 cm and 10 cm and legs 5 cm and 5 cm. Find the area.", true],
  ["one base angle, which leaves the area and perimeter open", "A trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["one angle, which leaves the area open", "A trapezoid has bases 6 cm and 10 cm. An angle measures 60 degrees. Find the area.", false],
  ["a denied right angle", "A trapezoid has bases 6 cm and 10 cm. It has no right angles. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["two legs without lengths", "A trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Both legs are unknown. Find the area and perimeter.", false],
  ["a range of base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are between 45 and 60 degrees. Find the area and perimeter.", false],
  ["denied base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are not 45 and 60 degrees. Find the area and perimeter.", false],
  ["legs that do not fit the base angle", "A trapezoid has bases 6 cm and 10 cm. Both legs are 5 cm. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["two base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are 45 and 60 degrees. Find the area and perimeter.", true],
  ["a height and an area that do not fit", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. Its area is 50 square cm. Find the area.", false],
  ["a height and a perimeter that do not fit", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. Its perimeter is 8 cm. Find the area.", false],
  ["an angle in words we do not read", "A trapezoid has bases 6 cm and 10 cm. Its legs are 5 cm and 5 cm. One base angle is about 60 degrees. Find the area.", false],
  ["the words of a school book", "The parallel sides of a trapezoid are 6 cm and 10 cm. The height of the trapezoid is 4 cm. What is the area?", true],
  ["a measure in a sentence we do not read", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. It covers 50 square cm. Find the area.", false],
  ["two heights offered", "A trapezoid has bases 6 cm and 10 cm. The height is 4 or 5 cm. Find the area.", false],
  ["the height of another thing", "A trapezoid has bases 6 cm and 10 cm. The height of the box is 4 cm. Find the area.", false],
  ["a plain height", "A trapezoid has bases 6 cm and 10 cm. The height is 4 cm. Find the area.", true],
  ["an isosceles trapezoid with one base angle", "An isosceles trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Find the area and perimeter.", true],
] as const;
it.each(IN_WORDS)("%s: approval decides on its own merits", async (_name, studentPrompt, right) => {
  m.payload = { assessment: { problemSets: [{ studentPrompt }] } };
  if (right) { await step(); expect(m.written).toHaveLength(1); }
  else { await expect(step()).rejects.toMatchObject(REFUSED); expect(m.written).toEqual([]); }
});
