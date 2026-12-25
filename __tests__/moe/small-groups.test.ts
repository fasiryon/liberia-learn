import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => { const table = () => ({ findMany: vi.fn(), count: vi.fn() }); return { school: table(), student: table(), auditLog: table(), studentProgress: table(), examAttempt: table(), placementTest: table(), interventionRecommendation: table(), studentGuardian: table(), district: table(), user: table(), assignmentSubmission: table(), homeworkSubmission: table(), exportRecord: table(), guardianMessage: table(), aIInteraction: table() }; });
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "m", role: "MOE_OFFICIAL" }) }));
vi.mock("@/lib/serverFlags", () => ({ isMoePortalEnabled: () => true }));

import { GET as summary } from "@/app/api/moe/export/summary-pdf/route";
import { getSchoolExportMetrics, schoolMetricsToCsvRows } from "@/lib/moe/exportUtils";
import { enoughPupils, tooFewAssessed } from "@/lib/moe/smallGroups";
import { getProductMetricsDashboard } from "@/lib/reporting/productMetrics";

const sat = (pupils: string[]) => pupils.map((studentId) => ({ studentId, score: 0.5, passed: true, submittedAt: new Date(), startedAt: new Date(), exam: { schoolId: "s" }, student: { userId: studentId } }));
const groups: [string, string[], boolean][] = [["four pupils", ["a", "b", "c", "d"], false], ["one pupil with five tries", Array(5).fill("a"), false], ["five pupils", ["a", "b", "c", "d", "e"], true]];
beforeEach(() => { for (const table of Object.values(db)) { table.findMany.mockReset().mockResolvedValue([]); table.count.mockReset().mockResolvedValue(0); } });

describe("five different pupils", () => {
  it("counts pupils, not tries, and never a pupil who is not known", () => { for (const [, pupils, shown] of groups) expect(enoughPupils(pupils)).toBe(shown); expect(enoughPupils([null, undefined, "a", "b", "c", "d"])).toBe(false); });
  it("a county with nobody assessed is empty, not hidden", () => { expect([0, 1, 4, 5].map(tooFewAssessed)).toEqual([false, true, true, false]); });
  it.each(groups)("%s: the school's exam average in the download", async (_, pupils, shown) => {
    db.school.findMany.mockResolvedValue([{ id: "s", name: "A School", county: "Bong", district: "Bong", District: null }]); db.examAttempt.findMany.mockResolvedValue(sat(pupils));
    const metrics = await getSchoolExportMetrics(); expect(metrics[0].avgExamScore).toBe(shown ? 50 : null); expect(schoolMetricsToCsvRows(metrics, "2026-12-24")[0][6]).toBe(shown ? 50 : "");
  });
  it.each(groups)("%s: the exam average in the summary", async (_, pupils, shown) => {
    db.examAttempt.findMany.mockResolvedValue(sat(pupils)); const page = await (await summary()).text(); expect(page.includes("Too few pupils to show")).toBe(!shown); expect(page.includes("50%")).toBe(shown);
  });
  it.each(groups)("%s: the pass rate inside a district's score", async (_, pupils, shown) => {
    db.district.findMany.mockResolvedValue([{ id: "d", name: "D", schools: [{ id: "s" }] }]); db.examAttempt.findMany.mockResolvedValue(sat(pupils));
    const outcomes = (await getProductMetricsDashboard({ schoolId: null })).nationalOutcomes!; expect(outcomes.lowestPerformingDistricts.map((row) => [row.examPassRate, row.compositeScore])).toEqual(shown ? [[100, 100]] : []); expect(outcomes.nationalExamPassRate).toBe(shown ? 100 : null);
  });
  it("a hidden pass rate is left out of the district's score, which keeps its other parts", async () => {
    db.district.findMany.mockResolvedValue([{ id: "d", name: "D", schools: [{ id: "s" }] }]); db.examAttempt.findMany.mockResolvedValue(sat(["a"])); db.studentProgress.findMany.mockResolvedValue([new Date(), null].map((completedAt) => ({ completedAt, scheduledWork: { class: { schoolId: "s" } } })));
    expect((await getProductMetricsDashboard({ schoolId: null })).nationalOutcomes!.topPerformingDistricts).toMatchObject([{ examPassRate: null, compositeScore: 50 }]);
  });
});
