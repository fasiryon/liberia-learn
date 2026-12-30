// Prisma leaves out a filter that is undefined, so an account without a school must never pass one on.
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ me: {} as Record<string, unknown>, asked: [] as { where: Record<string, unknown> }[] }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => m.me, requireRole: async () => m.me }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({}) }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isExamSystemEnabled: () => true, isGovCircuitBreakerTripped: () => false, isGovExportsEnabled: () => true, isGovNationalExportEnabled: () => false }));
vi.mock("@vercel/blob", () => ({ head: vi.fn() }));
vi.mock("@/lib/db", () => {
  const ask = <T,>(answer: T) => async (query: { where: Record<string, unknown> }) => { m.asked.push(query); return answer; };
  return { prisma: { exam: { findFirst: ask(null) }, lessonVideo: { findMany: ask([]), count: ask(0) }, exportRecord: { findMany: ask([]) }, class: { findMany: ask([]) } } };
});
import ExamPage from "@/app/teacher/exams/[examId]/page";
import AssignmentPage from "@/app/teacher/assignments/new/page";
import ExportsPage from "@/app/admin/governance/exports/page";
import { GET as videos } from "@/app/api/admin/videos/route";

const PLACES: [string, "schoolId" | "scopeId", () => Promise<unknown>][] = [
  ["the exam page", "schoolId", () => ExamPage({ params: { examId: "exam-1" } }).catch((error: Error) => expect(error.message).toBe("redirect /teacher/exams"))],
  ["the new assignment page", "schoolId", () => AssignmentPage({})],
  ["the exports page", "scopeId", () => ExportsPage()],
  ["the video list", "schoolId", () => videos(new NextRequest("http://localhost/api/admin/videos"))],
];
const be = (schoolId: string | null, isPlatformAdmin = false) => { m.me = { id: "me", role: "ADMIN", schoolId, isPlatformAdmin }; };
beforeEach(() => { m.asked = []; });

it.each(PLACES)("%s: an account without a school asks for nothing of any school", async (_, key, open) => {
  be(null); await open(); expect(m.asked.length).toBeGreaterThan(0); for (const { where } of m.asked) expect(where[key]).toBe("");
});
it.each(PLACES)("%s: a school's administrator asks for the own school", async (_, key, open) => {
  be("school-1"); await open(); expect(m.asked.length).toBeGreaterThan(0); for (const { where } of m.asked) expect(where[key]).toBe("school-1");
});
it.each(PLACES)("%s: a platform administrator without a school still sees all", async (_, key, open) => {
  be(null, true); await open(); expect(m.asked.length).toBeGreaterThan(0); for (const { where } of m.asked) expect(where[key]).toBeUndefined();
});
