/**
 * Atlas evening review (2026-11-05), G-3 P2: comparing the mark VALUE is not a durable revision fence. With the mark
 * already 80, two identical "80, expecting 80" requests both matched (200/200, two Grade writes, two audits); an A→B→A
 * sequence lets a stale request match again; notes-only changes are not fenced.
 *
 * Founder decision (2026-11-05): audit-based revision, no schema change. A submission's official revision is the id of
 * its latest `homework.grade.official` audit row (append-only, never reused; null before the first official mark). The
 * caller states `expectedRevision`; the route compares it with the latest audit id INSIDE the transaction, after the
 * per-(class, student) advisory lock that serializes every official write for the submission. A mismatch is 409
 * MARK_CHANGED with no submission write, no Grade write and no audit. The review list returns each submission's
 * revision, and Approve/Override send it.
 * Stateful in-memory database; real class authority. Native PostgreSQL proof is a CoS db-integration item.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Sub = { id: string; studentId: string; teacherScore: number | null; teacherNotes: string | null; aiScore: number | null };
const st = vi.hoisted(() => ({
  sub: null as unknown as Sub,
  audits: [] as Array<{ id: string; action: string; schoolId: string; details: Record<string, unknown>; createdAt: Date }>,
  gradeWrites: 0,
  seq: 0,
}));

vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "teacher-A", role: "TEACHER", schoolId: "school-A" }) }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: "school-A" }) }));
vi.mock("@/lib/audit", () => ({
  logAuditRequired: async (entry: { action: string; schoolId: string; details: Record<string, unknown> }) => {
    st.seq += 1;
    st.audits.push({ id: `audit-${String(st.seq).padStart(4, "0")}`, action: entry.action, schoolId: entry.schoolId, details: entry.details, createdAt: new Date(1_700_000_000_000 + st.seq) });
  },
}));
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("../helpers/lockedAuthorityTx");
  const byPath = (a: (typeof st.audits)[number], where: any) =>
    (!where.action || a.action === where.action) && (!where.schoolId || a.schoolId === where.schoolId) &&
    (!where.details || a.details[where.details.path[0]] === where.details.equals) &&
    (!where.OR || where.OR.some((w: any) => a.details[w.details.path[0]] === w.details.equals));
  const auditLog = {
    findFirst: async ({ where }: any) => [...st.audits].reverse().find((a) => byPath(a, where)) ?? null,
    findMany: async ({ where }: any) => [...st.audits].reverse().filter((a) => byPath(a, where)),
  };
  const tx = {
    ...lockedAuthorityReads({ user: () => ({ id: "teacher-A", role: "TEACHER", schoolId: "school-A" }), cls: () => ({ schoolId: "school-A", teacherId: "teacher-A" }), assignments: () => [] }),
    $executeRaw: async () => 1,
    auditLog,
    homeworkSubmission: {
      findUnique: async () => ({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }),
      updateMany: async ({ where, data }: any) => {
        if (where.id !== st.sub.id || (where.teacherScore !== undefined && where.teacherScore !== st.sub.teacherScore)) return { count: 0 };
        Object.assign(st.sub, data);
        return { count: 1 };
      },
      findMany: async () => (st.sub.teacherScore === null ? [] : [{ teacherScore: st.sub.teacherScore }]),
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
        findUnique: async () => ({ ...st.sub, submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], Homework: { classId: "class-A" } }),
        findMany: async () => [{ ...st.sub, homeworkId: "hw-1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], aiFeedback: null, Homework: { title: "HW" }, Student: { user: { name: "S" } } }],
      },
      $transaction: async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
    },
  };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import { POST } from "@/app/api/homework/grade/route";
import { GET } from "@/app/api/teacher/classes/[classId]/homework-review/route";
import { approveAiSuggestionRequest, overrideRequest } from "@/lib/gam/teacherReview";

const post = async (body: Record<string, unknown>) => {
  const res = await POST({ json: async () => ({ seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }), ...(body as object) }) } as never);
  return { status: res.status, body: await res.json() };
};
const latest = () => st.audits.at(-1)?.id ?? null;
const mark = (teacherScore: number, expectedTeacherScore: number | null, expectedRevision: string | null, teacherNotes?: string) =>
  post({ submissionId: "sub-1", teacherScore, expectedTeacherScore, expectedRevision, ...(teacherNotes !== undefined ? { teacherNotes } : {}) });

beforeEach(() => {
  st.sub = { id: "sub-1", studentId: "stu-A", teacherScore: null, teacherNotes: null, aiScore: 82 };
  st.audits = [];
  st.gradeWrites = 0;
  st.seq = 0;
});

describe("audit-based revision fence on POST /api/homework/grade", () => {
  it("requires expectedRevision (null before the first official mark, else a revision id) before any write", async () => {
    expect((await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null })).status).toBe(400);
    expect((await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null, expectedRevision: 5 })).status).toBe(400);
    expect(st.audits).toHaveLength(0);
  });

  it("same-score duplicate: two identical '80, expecting 80' requests write and audit once (Atlas reproduction)", async () => {
    expect((await mark(80, null, null)).status).toBe(200);
    const rev = latest();
    const [a, b] = [await mark(80, 80, rev), await mark(80, 80, rev)];
    expect([a.status, b.status]).toEqual([200, 409]);
    expect(b.body.code).toBe("MARK_CHANGED");
    expect(st.audits).toHaveLength(2);
    expect(st.gradeWrites).toBe(2);
  });

  it("A→B→A: a stale request that saw the first 80 cannot apply after 80→64→80", async () => {
    await mark(80, null, null);
    const staleRev = latest();
    expect((await mark(64, 80, staleRev)).status).toBe(200);
    expect((await mark(80, 64, latest())).status).toBe(200);
    const auditsBefore = st.audits.length;
    const stale = await mark(70, 80, staleRev);
    expect(stale.status).toBe(409);
    expect(st.sub.teacherScore).toBe(80);
    expect(st.audits).toHaveLength(auditsBefore);
  });

  it("notes-only changes are fenced too", async () => {
    await mark(80, null, null);
    const rev = latest();
    expect((await mark(80, 80, rev, "Show your working")).status).toBe(200);
    const late = await mark(80, 80, rev, "Different note");
    expect(late.status).toBe(409);
    expect(st.sub.teacherNotes).toBe("Show your working");
  });

  it("racing first marks: the second (also expecting no revision) is refused", async () => {
    expect((await mark(70, null, null)).status).toBe(200);
    expect((await mark(55, null, null)).status).toBe(409);
    expect(st.audits).toHaveLength(1);
  });
});

describe("the review list and the screen carry the revision", () => {
  it("GET returns each submission's latest official audit id as its revision (null before any)", async () => {
    const call = async () => (await (await GET(new Request("http://localhost/x"), { params: { classId: "class-A" } })).json()).submissions[0];
    expect((await call()).revision).toBeNull();
    await mark(70, null, null);
    expect((await call()).revision).toBe(latest());
  });

  it("Approve and Override send the row's revision", () => {
    const row = { submissionId: "sub-1", ai: { score: 82, feedback: null, status: "PROVISIONAL" as const }, official: null, revision: null };
    expect(approveAiSuggestionRequest(row).body).toMatchObject({ expectedRevision: null });
    const marked = { ...row, official: { score: 70, notes: null, status: "TEACHER_SCORED" as const }, revision: "audit-0001" };
    expect(overrideRequest(marked, "64", "").body).toMatchObject({ expectedRevision: "audit-0001", expectedTeacherScore: 70 });
  });
});
