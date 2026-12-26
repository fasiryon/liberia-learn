/**
 * Atlas R2 review of 5cf77124 (G-3 R2 REVISE): the revision head was chosen by createdAt DESC, id DESC, but
 * AuditLog.createdAt defaults to now() = TRANSACTION START. A transaction that began earlier but took the advisory lock
 * after another writer committed gets an OLDER timestamp; at millisecond precision two writers can also tie with ids in
 * either order. The head then stays on an earlier revision, and a replay of that revision writes again (Atlas probe:
 * 200/200, two Grade writes, two audits).
 *
 * Contract: under the lock, each official audit records `revisionSeq` = (head's seq ?? 0) + 1. The head is the audit
 * with the greatest revisionSeq; timestamps and ids never decide it. Audits written before this change (no seq) are
 * ordered by createdAt/id only when no sequenced audit exists. The write path and the review list use the same rule.
 * Fake database with CONTROLLED, non-monotonic createdAt and ids; real class authority.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Audit = { id: string; action: string; schoolId: string; details: Record<string, unknown>; createdAt: Date };
const st = vi.hoisted(() => ({
  score: null as number | null,
  audits: [] as Audit[],
  nextAudit: [] as Array<{ id: string; at: number }>, // the (id, transaction-start time) each successive audit gets
  gradeWrites: 0,
}));

vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "teacher-A", role: "TEACHER", schoolId: "school-A" }) }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: "school-A" }) }));
vi.mock("@/lib/audit", () => ({
  logAuditRequired: async (entry: { action: string; schoolId: string; details: Record<string, unknown> }) => {
    const next = st.nextAudit.shift();
    if (!next) throw new Error("test did not plan this audit");
    st.audits.push({ id: next.id, action: entry.action, schoolId: entry.schoolId, details: entry.details, createdAt: new Date(next.at) });
  },
}));
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("../helpers/lockedAuthorityTx");
  const matches = (a: Audit, where: any) =>
    (!where.action || a.action === where.action) && (!where.schoolId || a.schoolId === where.schoolId) &&
    (!where.details || a.details[where.details.path[0]] === where.details.equals) &&
    (!where.OR || where.OR.some((w: any) => a.details[w.details.path[0]] === w.details.equals));
  // Honors orderBy [{createdAt: desc}, {id: desc}] like PostgreSQL, so createdAt-based head selection is observable.
  const ordered = (rows: Audit[], orderBy: any) => {
    if (!orderBy) return rows;
    return [...rows].sort((x, y) => (y.createdAt.getTime() - x.createdAt.getTime()) || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0));
  };
  const pick = (a: Audit, select: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, (a as any)[k]])) : a);
  const auditLog = {
    findFirst: async ({ where, orderBy, select }: any) => { const r = ordered(st.audits.filter((a) => matches(a, where)), orderBy)[0]; return r ? pick(r, select) : null; },
    findMany: async ({ where, orderBy, select }: any) => ordered(st.audits.filter((a) => matches(a, where)), orderBy).map((a) => pick(a, select)),
  };
  const tx = {
    ...lockedAuthorityReads({ user: () => ({ id: "teacher-A", role: "TEACHER", schoolId: "school-A" }), cls: () => ({ schoolId: "school-A", teacherId: "teacher-A" }), assignments: () => [] }),
    $executeRaw: async () => 1,
    auditLog,
    homeworkSubmission: {
      findUnique: async () => ({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }),
      updateMany: async ({ where, data }: any) => {
        if (where.teacherScore !== undefined && where.teacherScore !== st.score) return { count: 0 };
        st.score = data.teacherScore;
        return { count: 1 };
      },
      findMany: async () => (st.score === null ? [] : [{ teacherScore: st.score }]),
    },
    grade: {
      findFirst: async () => (st.gradeWrites ? { id: "g1", percent: 0 } : null),
      create: async () => { st.gradeWrites += 1; return { id: "g1" }; },
      update: async () => { st.gradeWrites += 1; return { id: "g1" }; },
    },
  };
  return {
    prisma: {
      class: { findUnique: async () => ({ schoolId: "school-A", teacherId: "teacher-A" }) },
      teacherAssignment: { findMany: async () => [] },
      auditLog,
      homeworkSubmission: {
        findUnique: async () => ({ id: "sub-1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], studentId: "stu-A", teacherScore: st.score, Homework: { classId: "class-A" } }),
        findMany: async () => [{ id: "sub-1", homeworkId: "hw-1", studentId: "stu-A", submittedAt: new Date(), aiScore: 80, aiFeedback: null, teacherScore: st.score, teacherNotes: null, Homework: { title: "HW" }, Student: { user: { name: "S" } } }],
      },
      $transaction: async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
    },
  };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import { POST } from "@/app/api/homework/grade/route";
import { GET } from "@/app/api/teacher/classes/[classId]/homework-review/route";
import { officialHead } from "@/lib/gam/officialRevision";

const mark = async (teacherScore: number, expectedTeacherScore: number | null, expectedRevision: string | null) => {
  const res = await POST({ json: async () => ({ submissionId: "sub-1", teacherScore, expectedTeacherScore, expectedRevision, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }) }) } as never);
  return res.status;
};
const listedRevision = async () =>
  (await (await GET(new Request("http://localhost/x"), { params: { classId: "class-A" } })).json()).submissions[0].revision;

beforeEach(() => {
  st.score = null;
  st.audits = [];
  st.nextAudit = [];
  st.gradeWrites = 0;
});

describe("revision head follows serialized write order, not transaction-start time", () => {
  it("inversion: a later write recorded with an EARLIER createdAt becomes the head; replaying the older revision is refused", async () => {
    st.nextAudit = [{ id: "a-100", at: 2_000 }, { id: "a-200", at: 1_000 }]; // second write's tx started first
    expect(await mark(80, null, null)).toBe(200);              // head a-100 (seq 1)
    expect(await mark(64, 80, "a-100")).toBe(200);             // head a-200 (seq 2), but OLDER createdAt
    expect(await listedRevision()).toBe("a-200");
    st.nextAudit = [{ id: "a-300", at: 3_000 }];
    expect(await mark(64, 64, "a-100")).toBe(409);             // the stale replay Atlas reproduced (was 200)
    expect(st.audits).toHaveLength(2);
    expect(st.gradeWrites).toBe(2);
  });

  it("tie: two writes with the same millisecond and ids in reverse order still advance the head to the later write", async () => {
    st.nextAudit = [{ id: "z-first", at: 5_000 }, { id: "a-second", at: 5_000 }];
    expect(await mark(80, null, null)).toBe(200);
    expect(await mark(70, 80, "z-first")).toBe(200);
    expect(await listedRevision()).toBe("a-second");
    expect(await mark(70, 70, "z-first")).toBe(409);
  });

  it("each official audit records revisionSeq = head + 1 (1, 2, 3)", async () => {
    st.nextAudit = [{ id: "r1", at: 9_000 }, { id: "r2", at: 1_000 }, { id: "r3", at: 5_000 }];
    await mark(80, null, null);
    await mark(70, 80, "r1");
    await mark(60, 70, "r2");
    expect(st.audits.map((a) => a.details.revisionSeq)).toEqual([1, 2, 3]);
    expect(await listedRevision()).toBe("r3");
  });
});

describe("officialHead (shared by the write path and the review list)", () => {
  const audit = (id: string, at: number, seq?: number) => ({ id, createdAt: new Date(at), details: seq === undefined ? { submissionId: "s" } : { submissionId: "s", revisionSeq: seq } });
  it("picks the greatest revisionSeq regardless of createdAt and id", () => {
    expect(officialHead([audit("b", 9, 1), audit("a", 1, 3), audit("c", 5, 2)])).toEqual({ id: "a", seq: 3 });
  });
  it("legacy audits without a seq: newest createdAt, then id; any sequenced audit outranks them", () => {
    expect(officialHead([audit("x", 1), audit("y", 2)])).toEqual({ id: "y", seq: 0 });
    expect(officialHead([audit("y", 2), audit("old-seq", 1, 1)])).toEqual({ id: "old-seq", seq: 1 });
  });
  it("no audits: no head", () => {
    expect(officialHead([])).toBeNull();
  });
});
