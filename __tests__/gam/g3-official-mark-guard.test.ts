/**
 * Founder requirement (2026-11-05, G-3 decision): the server must independently protect against duplicate or concurrent
 * official-mark writes; the refreshed UI is not the guard.
 *
 * Contract for POST /api/homework/grade (on top of AT-GRADE-01-HW, whose authority and audit are unchanged):
 *  - the caller states `expectedTeacherScore`: null when the submission is unmarked, otherwise the mark it saw;
 *    missing or malformed is 400 before any write;
 *  - the submission write is a compare-and-set inside the transaction (`updateMany WHERE id AND teacherScore =
 *    expected`); a duplicate or racing request finds count 0 and gets 409 MARK_CHANGED with no Grade write and no audit;
 *  - official writes for one (class, student) are serialized with a transaction-scoped advisory lock taken before the
 *    class average is recomputed, so two submissions cannot overwrite each other's Grade.
 * Real class authority; database mocked (native PostgreSQL proof is a CoS db-integration item).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  actor: { id: "teacher-A", role: "TEACHER", schoolId: "school-A" },
  storedScore: null as number | null,
  calls: [] as string[],
  txUpdateMany: vi.fn(),
  txUpdate: vi.fn(),
  txExecuteRaw: vi.fn(),
  gradeCreate: vi.fn(),
  gradeUpdate: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireRole: async () => m.actor }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: m.actor.schoolId }) }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: m.audit }));
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("../helpers/lockedAuthorityTx");
  const tx = {
    ...lockedAuthorityReads({ user: () => m.actor, cls: () => ({ schoolId: "school-A", teacherId: "teacher-A" }), assignments: () => [] }),
    $executeRaw: m.txExecuteRaw,
    auditLog: { findFirst: async () => null, findMany: async () => [] }, // revision fence: no prior official audit in these cases
    homeworkSubmission: {
      update: m.txUpdate,
      findUnique: async () => ({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }),
      updateMany: m.txUpdateMany,
      findMany: async () => { m.calls.push("findMany"); return [{ teacherScore: 70 }]; },
    },
    grade: { findFirst: async () => null, create: m.gradeCreate, update: m.gradeUpdate },
  };
  return {
    prisma: {
      class: { findUnique: async () => ({ schoolId: "school-A", teacherId: "teacher-A" }) },
      teacherAssignment: { findMany: async () => [] },
      homeworkSubmission: {
        findUnique: async () => ({ id: "sub-1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], studentId: "stu-A", teacherScore: m.storedScore, Homework: { classId: "class-A" } }),
      },
      $transaction: async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
    },
  };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import { POST } from "@/app/api/homework/grade/route";

const post = async (body: Record<string, unknown>) => {
  const res = await POST({ json: async () => ({ seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }), ...(body as object) }) } as never);
  return { status: res.status, body: await res.json() };
};
const noOfficialWrite = () => {
  expect(m.gradeCreate).not.toHaveBeenCalled();
  expect(m.gradeUpdate).not.toHaveBeenCalled();
  expect(m.audit).not.toHaveBeenCalled();
  expect(m.txUpdate).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  m.calls = [];
  m.storedScore = null;
  m.txExecuteRaw.mockImplementation(async () => { m.calls.push("lock"); return 1; });
  m.txUpdateMany.mockImplementation(async (args: { where: { teacherScore: number | null } }) => {
    m.calls.push("claim");
    return { count: args.where.teacherScore === m.storedScore ? 1 : 0 };
  });
  m.gradeCreate.mockResolvedValue({ id: "g1" });
});

describe("POST /api/homework/grade: duplicate and concurrent official-mark protection", () => {
  it("requires expectedTeacherScore (null or a number) before any write", async () => {
    expect((await post({ submissionId: "sub-1", teacherScore: 70 })).status).toBe(400);
    expect((await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: "70" })).status).toBe(400);
    for (const seenWork of [undefined, null, "2026-11-05T10:00:00.000Z"]) {
      expect((await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null, expectedRevision: null, seenWork })).status).toBe(400);
    }
    expect(m.txUpdateMany).not.toHaveBeenCalled();
    noOfficialWrite();
  });

  it("first mark: compare-and-set on the unmarked state, then Grade and audit in the same transaction", async () => {
    const res = await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null, expectedRevision: null });
    expect(res.status).toBe(200);
    expect(m.txUpdateMany).toHaveBeenCalledWith({ where: { id: "sub-1", teacherScore: null, submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: { equals: ["Read"] } }, data: { teacherScore: 70, teacherNotes: undefined } });
    expect(m.gradeCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ classId: "class-A", studentId: "stu-A", percent: 70 }) });
    expect(m.audit).toHaveBeenCalledTimes(1);
  });

  it("a duplicate submit of the same first mark is refused with 409 MARK_CHANGED and writes nothing official", async () => {
    m.storedScore = 70; // the first request already committed
    const res = await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null, expectedRevision: null });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("MARK_CHANGED");
    expect(m.gradeCreate).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("an override must name the mark it replaces; a stale expectation is refused", async () => {
    m.storedScore = 70;
    expect((await post({ submissionId: "sub-1", teacherScore: 64, expectedTeacherScore: 70, expectedRevision: null })).status).toBe(200);
    vi.clearAllMocks();
    m.txUpdateMany.mockImplementation(async () => ({ count: 0 }));
    expect((await post({ submissionId: "sub-1", teacherScore: 60, expectedTeacherScore: 70, expectedRevision: null })).status).toBe(409);
    noOfficialWrite();
  });

  it("serializes official writes per (class, student) with a transaction lock before recomputing the Grade", async () => {
    await post({ submissionId: "sub-1", teacherScore: 70, expectedTeacherScore: null, expectedRevision: null });
    expect(m.calls.indexOf("lock")).toBeGreaterThanOrEqual(0);
    expect(m.calls.indexOf("lock")).toBeLessThan(m.calls.indexOf("claim"));
    expect(m.calls.indexOf("claim")).toBeLessThan(m.calls.indexOf("findMany"));
    const [strings, ...values] = m.txExecuteRaw.mock.calls[0];
    expect((strings as string[]).join("?")).toMatch(/pg_advisory_xact_lock\(hashtext\(\?\)\)/);
    expect(values).toEqual(["homework-grade:class-A:stu-A"]);
  });
});

describe("clients state the mark they saw", () => {
  it("approve and override send expectedTeacherScore from the authoritative row", async () => {
    const { approveAiSuggestionRequest, overrideRequest } = await import("@/lib/gam/teacherReview");
    const unmarked = { submissionId: "s", ai: { score: 82.6, feedback: null, status: "PROVISIONAL" as const }, official: null };
    expect(approveAiSuggestionRequest(unmarked).body).toMatchObject({ expectedTeacherScore: null, expectedRevision: null });
    const marked = { ...unmarked, official: { score: 70, notes: null, status: "TEACHER_SCORED" as const } };
    expect(overrideRequest(marked, "64", "").body).toMatchObject({ teacherScore: 64, expectedTeacherScore: 70, expectedRevision: null });
  });
});
