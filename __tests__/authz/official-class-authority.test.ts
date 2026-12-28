/** Adapted from accepted D-RET 4ea9dbd2 excuse-authority matrix. Only the import/call harness changes to exercise the shared class.grade.official helper; original consumer test remains unchanged on T1. */
import { describe, expect, it, vi } from "vitest";
import { authorizeClassAccessWithClient } from "@/lib/authz/classAuthority";
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: () => { throw Error("Global client forbidden in supplied-client authority"); } }) }));
const authorizeRetentionExcuse = (tx: Parameters<typeof authorizeClassAccessWithClient>[0], user: Parameters<typeof authorizeClassAccessWithClient>[1], classId: string) => authorizeClassAccessWithClient(tx, user, { classId, fn: "class.grade.official" });

const CLASSES: Record<string, { schoolId: string; teacherId: string | null }> = {
  "class-a": { schoolId: "school-1", teacherId: "teacher-a" },
  "class-b": { schoolId: "school-1", teacherId: "teacher-b" },
  "class-x": { schoolId: "school-2", teacherId: "teacher-x" },
};
function fakeTx() {
  const queries: string[] = [];
  return {
    queries,
    $queryRaw: vi.fn(async (sql: { strings?: readonly string[]; sql?: string; values: unknown[] }) => {
      const text = sql.sql ?? (sql.strings ?? []).join("?");
      queries.push(text);
      if (!/FROM "Class"/.test(text)) return []; // TeacherAssignment rows never grant a teacher-only function
      const [id, school] = sql.values as [string, string];
      const row = CLASSES[id];
      return row && row.schoolId === school ? [{ schoolId: row.schoolId, teacherId: row.teacherId }] : [];
    }),
    class: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => CLASSES[where.id] ?? null) },
    teacherAssignment: { findMany: vi.fn(async () => [{ subject: "MATH" }]) },
  };
}
const viewer = (id: string, role: string, schoolId: string | null = "school-1") => ({ id, role, schoolId }) as never;

it("never grants from an unlocked same-school classification row", async () => {
  const tx = fakeTx(); tx.$queryRaw.mockResolvedValue([]);
  expect(await authorizeRetentionExcuse(tx as never, viewer("teacher-a", "TEACHER"), "class-a")).toEqual({ allowed: false, reason: "cross_school" });
});

describe("D-RET excuse authority = class.grade.official (class teacher OR school ADMIN)", () => {
  it("allows the class's own teacher, reading the Class row FOR SHARE inside the transaction", async () => {
    const tx = fakeTx();
    expect(await authorizeRetentionExcuse(tx as never, viewer("teacher-a", "TEACHER"), "class-a")).toEqual({ allowed: true, basis: "CLASS_TEACHER" });
    expect(tx.queries.some((q) => /FROM "Class"/.test(q) && /FOR SHARE/.test(q))).toBe(true);
  });
  it("allows an ADMIN of the class's school", async () => {
    expect(await authorizeRetentionExcuse(fakeTx() as never, viewer("admin-1", "ADMIN"), "class-a")).toEqual({ allowed: true, basis: "SCHOOL_ADMIN" });
  });
  it("denies another class's teacher in the same school, even one with a subject assignment (teacher-only function)", async () => {
    expect(await authorizeRetentionExcuse(fakeTx() as never, viewer("teacher-b", "TEACHER"), "class-a")).toEqual({ allowed: false, reason: "class_teacher_only" });
  });
  it("denies an ADMIN of another school", async () => {
    expect(await authorizeRetentionExcuse(fakeTx() as never, viewer("admin-2", "ADMIN", "school-2"), "class-a")).toEqual({ allowed: false, reason: "cross_school" });
  });
  it("denies students, guardians and other roles, and a viewer with no school", async () => {
    for (const role of ["STUDENT", "GUARDIAN", "DISTRICT_ADMIN", "MOE_OFFICIAL", "MOE_SUPER_ADMIN", "MOE_DISTRICT_ADMIN"])
      expect(await authorizeRetentionExcuse(fakeTx() as never, viewer(`u-${role}`, role), "class-a"), role).toEqual({ allowed: false, reason: "role_not_permitted" });
    expect(await authorizeRetentionExcuse(fakeTx() as never, viewer("teacher-a", "TEACHER", null), "class-a")).toEqual({ allowed: false, reason: "no_viewer_school" });
  });
  it("denies a missing class", async () => {
    expect(await authorizeRetentionExcuse(fakeTx() as never, viewer("admin-1", "ADMIN"), "class-none")).toEqual({ allowed: false, reason: "class_missing" });
  });
});
