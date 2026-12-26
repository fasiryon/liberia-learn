import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A small school: Ann teaches c-1, Ben teaches c-2, nobody teaches c-3, and c-9 is another school's class.
const h = vi.hoisted(() => ({ user: {} as any, grader: vi.fn(), update: vi.fn(), grade: vi.fn() }));
const classes: any[] = [
  { id: "c-1", name: "Class one", schoolId: "s-1", teacherId: "ann" }, { id: "c-2", name: "Class two", schoolId: "s-1", teacherId: "ben" },
  { id: "c-3", name: "Class three", schoolId: "s-1", teacherId: null }, { id: "c-9", name: "Class nine", schoolId: "s-9", teacherId: "zoe" },
];
const enrolled = new Set(["stu-1:c-1"]);
const homework = classes.map((c) => ({ id: `hw-${c.id}`, title: `Work of ${c.id}`, classId: c.id, createdAt: new Date(0), dueAt: null, instructions: null, questions: [], Class: { ...c, School: { name: c.schoolId } }, submissions: [] }));
const inClass = (id: string, where: any): boolean => {
  const c = classes.find((x) => x.id === id);
  return !where || Object.entries(where).every(([key, want]: [string, any]) => key === "enrollments" ? enrolled.has(`${want.some.studentId}:${id}`) : c[key] === want);
};
const wanted = (where: any = {}) => homework.filter((x) => (!where.id || x.id === where.id) && (!where.classId || x.classId === where.classId) && inClass(x.classId, where.Class));

vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => true), logAuditRequired: vi.fn(async () => true) }));
vi.mock("@/lib/db", async () => {
  // The write transaction reads the account and the class again, on locked rows. These answer from the same small school.
  const { lockedAuthorityReads } = await import("@/__tests__/helpers/lockedAuthorityTx");
  const reads = lockedAuthorityReads({ user: () => h.user, cls: ({ where }) => classes.find((c) => c.id === where.id) ?? null, assignments: () => [] });
  const prisma: any = {
    student: { findFirst: vi.fn(async () => ({ id: "stu-1" })), findUnique: vi.fn(async () => ({ id: "stu-1" })) },
    class: { findMany: vi.fn(async ({ where }: any) => classes.filter((c) => c.teacherId === where.teacherId)), findUnique: vi.fn(async ({ where }: any) => classes.find((c) => c.id === where.id) ?? null) },
    homework: { findMany: vi.fn(async ({ where }: any = {}) => wanted(where)), findFirst: vi.fn(async ({ where }: any) => wanted(where)[0] ?? null) },
    homeworkSubmission: {
      findUnique: vi.fn(async ({ where }: any) => {
        const Class = classes.find((c) => `sub-${c.id}` === where.id);
        return Class ? { id: where.id, studentId: "stu-1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["private"], aiScore: 0.5, aiFeedback: {}, Homework: { classId: Class.id, Class }, Student: { user: { schoolId: Class.schoolId } } } : null;
      }),
      findMany: vi.fn(async () => []),
      update: (args: any) => h.update(args),
      updateMany: async (args: any) => { h.update(args); return { count: 1 }; },
    },
    grade: { findFirst: vi.fn(async () => null), create: h.grade, update: h.grade },
    auditLog: { findMany: vi.fn(async () => []) },
    $executeRaw: vi.fn(async () => 0),
  };
  prisma.$transaction = async (work: any) => work({ ...prisma, ...reads });
  return { prisma };
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => ({ user: h.user })) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/app/teacher/TeacherDashboardBackLink", () => ({ TeacherDashboardBackLink: () => null }));
vi.mock("@/lib/auth", () => ({
  authOptions: {}, requireUser: vi.fn(async () => h.user),
  requireRole: vi.fn(async (...roles: string[]) => { if (!roles.includes(h.user.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return h.user; }),
}));
vi.mock("@/lib/tenant", () => ({ requireTenant: vi.fn(async () => ({ schoolId: h.user.schoolId })) }));
vi.mock("@/lib/ai/homework-grader", () => ({ HomeworkGrader: { suggest: h.grader } }));

import { homeworkWork } from "@/lib/gam/seenWork";
import { GET as openHomework } from "@/app/api/homework/[id]/route";
import { POST as grade } from "@/app/api/homework/grade/route";
import { POST as review } from "@/app/api/homework/review/route";
import StudentHomeworkList from "@/app/student/homework/page";
import TeacherHomeworkList from "@/app/teacher/homework/page";

const as = (role: string, id: string, schoolId: string | null = "s-1") => { h.user = { id, role, schoolId }; };
const html = async (page: Promise<any>) => renderToStaticMarkup(await page);
beforeEach(() => { vi.clearAllMocks(); h.update.mockImplementation(async ({ where }: any) => ({ id: where.id, studentId: "stu-1", answers: ["private"], Homework: { classId: where.id.slice(4) } })); h.grade.mockResolvedValue({ id: "g-1" }); });

describe("homework addresses that no screen uses", () => {
  it.each(["app/api/submissions/route.ts", "app/api/submissions/create/route.ts", "app/api/homework/latest/route.ts", "app/api/homework/submissions/route.ts"])("%s is gone", (file) => {
    expect(existsSync(join(process.cwd(), file))).toBe(false);
  });
});

describe("a teacher's homework screen", () => {
  it("shows the teacher's own chosen class", async () => {
    as("TEACHER", "ann");
    expect(await html(TeacherHomeworkList({ searchParams: { classId: "c-1" } }))).toContain("Work of c-1");
  });
  it.each(["c-2", "c-3", "c-9"])("asked for %s, it shows the teacher's own class instead", async (classId) => {
    as("TEACHER", "ann");
    const page = await html(TeacherHomeworkList({ searchParams: { classId } }));
    expect(page).not.toContain(`Work of ${classId}`);
    expect(page).toContain("Work of c-1");
  });
});

describe("a student's homework", () => {
  it("lists only the student's own classes", async () => {
    as("STUDENT", "u-1");
    const page = await html(StudentHomeworkList());
    expect(page).toContain("Work of c-1");
    for (const other of ["c-2", "c-3", "c-9"]) expect(page).not.toContain(`Work of ${other}`);
  });
  it.each([["hw-c-1", 200], ["hw-c-2", 404], ["hw-c-9", 404]])("opening %s gives %i", async (id, status) => {
    as("STUDENT", "u-1");
    expect((await openHomework(new Request("http://localhost/x"), { params: { id: String(id) } })).status).toBe(status);
  });
});

const send = (route: (r: Request) => Promise<Response>, body: unknown) => route(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));
describe.each([["review", review, {}], ["grade", grade, { teacherScore: 80, expectedTeacherScore: null, expectedRevision: null }]] as const)("homework %s", (_name, route, extra) => {
  it.each([
    ["the class teacher", "TEACHER", "ann", "s-1", "sub-c-1", 200],
    ["an administrator of the school", "ADMIN", "adm", "s-1", "sub-c-2", 200],
    ["another teacher of the school", "TEACHER", "ann", "s-1", "sub-c-2", 403],
    ["a teacher, for a class without a teacher", "TEACHER", "ann", "s-1", "sub-c-3", 403],
    ["an administrator of another school", "ADMIN", "adm", "s-1", "sub-c-9", 403],
    ["the class teacher after a move to another school", "TEACHER", "zoe", "s-1", "sub-c-9", 403],
  ] as const)("%s", async (_who, role, id, schoolId, submissionId, status) => {
    as(role, id, schoolId);
    const res = await send(route, { submissionId, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["private"] }), ...extra });
    expect(res.status).toBe(status);
    if (status === 403) {
      expect(JSON.stringify(await res.json())).not.toContain("private");
      expect(h.update).not.toHaveBeenCalled(); expect(h.grader).not.toHaveBeenCalled(); expect(h.grade).not.toHaveBeenCalled();
    }
  });
});
