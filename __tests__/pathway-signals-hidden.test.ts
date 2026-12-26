import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudentExamReadiness } from "@/lib/outcomes/examReadiness";
import type { StudentSkillBadge } from "@/lib/badges/studentBadges";

const readiness = vi.hoisted(() => ({ readinessScore: 95, subjects: [] }));
const badges = vi.hoisted(() => [{ id: "fractions-mastery", earned: true }]);

vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => ({ id: "user-1", role: "STUDENT", schoolId: "school-1" })) }));
vi.mock("@/lib/db", () => {
  const empty = { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => ({ id: "student-1" })) };
  return { prisma: { student: empty, studentMasteryProfile: empty, derivedStudentProgress: empty, interventionChain: empty } };
});
vi.mock("@/lib/student/progressSummary", () => ({ buildStudentProgressSummary: vi.fn(async () => ({})) }));
vi.mock("@/lib/student/learningIntelligence", () => ({ buildStudentLearningIntelligence: vi.fn(async () => ({})) }));
vi.mock("@/lib/badges/studentBadges", () => ({ buildStudentSkillBadges: vi.fn(async () => badges) }));
vi.mock("@/lib/outcomes/examReadiness", () => ({ buildStudentExamReadiness: vi.fn(async () => readiness) }));

const saved = process.env.ENABLE_PATHWAY_HOOKS;

// One badge, or a high score in other subjects, must never tell a pupil they are "ready" for a pathway.
describe.each([["not set", undefined], ["true", "true"], ["false", "false"]])("pathway signals stay hidden when the setting is %s", (_name, value) => {
  beforeEach(() => { if (value === undefined) delete process.env.ENABLE_PATHWAY_HOOKS; else process.env.ENABLE_PATHWAY_HOOKS = value; });
  afterEach(() => { if (saved === undefined) delete process.env.ENABLE_PATHWAY_HOOKS; else process.env.ENABLE_PATHWAY_HOOKS = saved; });

  it("in the student passport", async () => {
    const { buildStudentPassport } = await import("@/lib/passport/buildStudentPassport");
    const passport = await buildStudentPassport("student-1");
    expect(passport.pathwayHooks).toEqual([]);
    expect(passport.badges).toEqual(badges);
  });

  it("in the progress data", async () => {
    const { GET } = await import("@/app/api/student/progress/route");
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.pathwayHooks).toEqual([]);
    expect(body.badges).toEqual(badges);
    expect(body.examReadiness).toEqual(readiness);
  });
});

it("the calculation being hidden is the one that calls a single badge ready", async () => {
  const { buildPathwayHooks } = await import("@/lib/outcomes/pathways");
  const hooks = buildPathwayHooks({ readinessScore: 0, subjects: [], strongSubjects: [], weakSubjects: [], recommendedPractice: [] } as unknown as StudentExamReadiness, badges as unknown as StudentSkillBadge[]);
  expect(hooks.find((hook) => hook.pathwayKey === "stem-foundation")?.readinessLevel).toBe("ready");
});
