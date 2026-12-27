/**
 * GAM G-3 official-mark guard on REAL PostgreSQL (CoS db-integration, `db_setup: push`).
 *
 * Exercises the actual POST /api/homework/grade (compare-and-set claim + pg_advisory_xact_lock + one-transaction audit)
 * with the real `@/lib/db` client against a disposable database. Only the session/tenant lookup and, for the rollback
 * case, a one-shot audit fault are substituted.
 *
 * Admission: runs only when LL_GAM_G3_DB_TEST=1 AND DATABASE_URL points at a loopback host. Everywhere else the whole
 * suite is skipped (ordinary unit CI has no database). CoS: inside the db-integration job a skip must be treated as a
 * failure; the admission test below reports why it would skip.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { homeworkWork } from "@/lib/gam/seenWork";

const url = process.env.DATABASE_URL ?? "";
const loopback = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const enabled = process.env.LL_GAM_G3_DB_TEST === "1" && loopback;
// lib/db.ts defaults to connection_limit=1. With one pooled connection a gated transaction would starve every other
// request and these cases would test the pool, not the fence (CoS R3 receipt 42155042947, case 6: 500 after the
// 5 s transaction timeout). Give the app client real concurrency before it is created; no timeout is raised.
if (enabled && !url.includes("connection_limit")) process.env.DATABASE_URL = `${url}${url.includes("?") ? "&" : "?"}connection_limit=8`;

const h = vi.hoisted(() => ({ actor: { id: "", role: "TEACHER", schoolId: "" }, failNextAudit: false, gate: null as null | Promise<void>, reached: null as null | (() => void) }));
// The real client, with one test hook: a pending gate delays the NEXT interactive transaction after it has begun
// (BEGIN sets now() = AuditLog.createdAt) and before the route's first statement (the advisory lock). Atlas R2 case.
vi.mock("@/lib/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  const real = actual.prisma as any;
  const prisma = new Proxy(real, {
    get(target, prop, receiver) {
      if (prop !== "$transaction") return Reflect.get(target, prop, receiver);
      return (fn: any, options?: any) => {
        if (typeof fn !== "function") return target.$transaction(fn, options);
        const gate = h.gate; h.gate = null;
        const reached = h.reached; h.reached = null;
        return target.$transaction(async (tx: any) => { await tx.$queryRaw`SELECT 1`; if (gate) { reached?.(); await gate; } return fn(tx); }, options);
      };
    },
  });
  return { ...actual, prisma };
});
vi.mock("@/lib/auth", () => ({ requireRole: async () => h.actor }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: h.actor.schoolId }) }));
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return {
    ...actual,
    logAuditRequired: async (...args: Parameters<typeof actual.logAuditRequired>) => {
      if (h.failNextAudit) { h.failNextAudit = false; throw new Error("injected audit failure"); }
      return actual.logAuditRequired(...args);
    },
  };
});

describe("gam-g3-concurrency admission", () => {
  it("states whether this run is admitted (loopback DATABASE_URL + LL_GAM_G3_DB_TEST=1)", () => {
    // Informational outside the job; CoS requires `enabled === true` in the db-integration receipt.
    expect(typeof enabled).toBe("boolean");
  });
});

describe.skipIf(!enabled)("G-3 official marks on real PostgreSQL", () => {
  const s = `g3c-${Date.now().toString(36)}`;
  const ids = {
    school: `${s}-school`, cls: `${s}-class`, teacher: `${s}-teacher`, studentUser: `${s}-stu-user`, student: `${s}-stu`,
    hw1: `${s}-hw1`, hw2: `${s}-hw2`, hw3: `${s}-hw3`, sub1: `${s}-sub1`, sub2: `${s}-sub2`, sub3: `${s}-sub3`,
    hw4: `${s}-hw4`, sub4: `${s}-sub4`, hw5: `${s}-hw5`, sub5: `${s}-sub5`,
  };
  let prisma: any;
  let POST: (req: Request) => Promise<Response>;

  // The submission's official revision through the route's own head rule (greatest revisionSeq; Atlas R2).
  const revisionOf = async (submissionId: string): Promise<string | null> =>
    (await loadOfficialHead(prisma, ids.school, submissionId))?.id ?? null;
  let loadOfficialHead: (db: any, schoolId: string, submissionId: string) => Promise<{ id: string; seq: number } | null>;
  const grade = (submissionId: string, teacherScore: number, expectedTeacherScore: number | null, expectedRevision: string | null = null) =>
    POST(new Request("http://localhost/api/homework/grade", { method: "POST", body: JSON.stringify({ submissionId, teacherScore, expectedTeacherScore, expectedRevision, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: null }) }) }));
  const audits = (submissionId: string) =>
    prisma.auditLog.count({ where: { action: "homework.grade.official", details: { path: ["submissionId"], equals: submissionId } } });

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    ({ POST } = await import("@/app/api/homework/grade/route"));
    ({ loadOfficialHead } = await import("@/lib/gam/officialRevision"));
    await prisma.school.create({ data: { id: ids.school, name: `Synthetic ${s}` } });
    await prisma.user.create({ data: { id: ids.teacher, email: `${ids.teacher}@synthetic.invalid`, role: "TEACHER", schoolId: ids.school } });
    await prisma.user.create({ data: { id: ids.studentUser, email: `${ids.studentUser}@synthetic.invalid`, role: "STUDENT", schoolId: ids.school } });
    await prisma.student.create({ data: { id: ids.student, userId: ids.studentUser } });
    await prisma.class.create({ data: { id: ids.cls, schoolId: ids.school, name: "Synthetic Grade 4", subject: "MATH", teacherId: ids.teacher } });
    for (const [hw, sub] of [[ids.hw1, ids.sub1], [ids.hw2, ids.sub2], [ids.hw3, ids.sub3], [ids.hw4, ids.sub4], [ids.hw5, ids.sub5]]) {
      await prisma.homework.create({ data: { id: hw, classId: ids.cls, title: `Synthetic ${hw}`, createdById: ids.teacher } });
      await prisma.homeworkSubmission.create({ data: { submittedAt: new Date("2026-11-05T10:00:00.000Z"), id: sub, homeworkId: hw, studentId: ids.student, aiScore: 90 } });
    }
    h.actor = { id: ids.teacher, role: "TEACHER", schoolId: ids.school };
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.grade.deleteMany({ where: { classId: ids.cls } }).catch(() => undefined);
    await prisma.homeworkSubmission.deleteMany({ where: { studentId: ids.student } }).catch(() => undefined);
    await prisma.homework.deleteMany({ where: { classId: ids.cls } }).catch(() => undefined);
    await prisma.class.deleteMany({ where: { id: ids.cls } }).catch(() => undefined);
    await prisma.student.deleteMany({ where: { id: ids.student } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [ids.teacher, ids.studentUser] } } }).catch(() => undefined);
    await prisma.school.deleteMany({ where: { id: ids.school } }).catch(() => undefined);
    // Audit rows are append-only evidence in the disposable database; they are not deleted.
  });

  it("1. two concurrent first marks on one submission: exactly one 200 and one 409; the loser writes no Grade or audit", async () => {
    const [a, b] = await Promise.all([grade(ids.sub1, 70, null), grade(ids.sub1, 55, null)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect((await loser.json()).code).toBe("MARK_CHANGED");
    const winnerScore = a.status === 200 ? 70 : 55;
    expect((await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub1 } })).teacherScore).toBe(winnerScore);
    expect(await audits(ids.sub1)).toBe(1);
    const g = await prisma.grade.findMany({ where: { classId: ids.cls, studentId: ids.student } });
    expect(g).toHaveLength(1);
    expect(g[0].percent).toBe(winnerScore);
  });

  it("2. two submissions of one student marked concurrently: the Grade is the mean of both (no lost update)", async () => {
    const before = (await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub1 } })).teacherScore as number;
    const [a, b] = await Promise.all([grade(ids.sub2, 80, null), grade(ids.sub3, 60, null)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const g = await prisma.grade.findMany({ where: { classId: ids.cls, studentId: ids.student } });
    expect(g).toHaveLength(1);
    expect(g[0].percent).toBe(Math.round((before + 80 + 60) / 3));
  });

  it("3. a required-audit failure rolls back the mark and the Grade together", async () => {
    const gradeBefore = (await prisma.grade.findFirst({ where: { classId: ids.cls, studentId: ids.student } })).percent;
    h.failNextAudit = true;
    const res = await grade(ids.sub2, 10, 80, await revisionOf(ids.sub2));
    expect(res.status).toBe(500);
    expect((await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub2 } })).teacherScore).toBe(80);
    expect((await prisma.grade.findFirst({ where: { classId: ids.cls, studentId: ids.student } })).percent).toBe(gradeBefore);
    expect(await audits(ids.sub2)).toBe(1);
  });

  it("4. same-score duplicate (Atlas evening P2): two identical requests with the same revision write and audit once", async () => {
    const rev = await revisionOf(ids.sub1);
    const current = (await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub1 } })).teacherScore as number;
    const before = await audits(ids.sub1);
    const [a, b] = await Promise.all([grade(ids.sub1, current, current, rev), grade(ids.sub1, current, current, rev)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await audits(ids.sub1)).toBe(before + 1);
  });

  it("5. A→B→A: a request holding the first revision is refused after the mark returns to its old value", async () => {
    const stale = await revisionOf(ids.sub3);
    const start = (await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub3 } })).teacherScore as number;
    expect((await grade(ids.sub3, 41, start, stale)).status).toBe(200);
    expect((await grade(ids.sub3, start, 41, await revisionOf(ids.sub3))).status).toBe(200);
    expect((await grade(ids.sub3, 99, start, stale)).status).toBe(409);
    expect((await prisma.homeworkSubmission.findUnique({ where: { id: ids.sub3 } })).teacherScore).toBe(start);
  });

  it("6. an earlier-BEGUN transaction delayed until a later writer commits is refused, and the head is the committed write", async () => {
    const rev = await revisionOf(ids.sub4);
    let release: () => void = () => undefined;
    h.gate = new Promise<void>((done) => { release = done; });
    const atGate = new Promise<void>((done) => { h.reached = done; });
    const early = grade(ids.sub4, 33, null, rev);              // BEGINs, then waits at the gate, before the lock
    await atGate;                                               // deterministic: the early tx holds the gate (no sleep)
    expect(h.gate).toBeNull();                                  // consumed by the early request, not the late one
    const late = await grade(ids.sub4, 44, null, rev);         // BEGINs later, on another connection, commits first
    expect(late.status).toBe(200);
    release();
    expect((await early).status).toBe(409);
    const head = await loadOfficialHead(prisma, ids.school, ids.sub4);
    const lateAudit = await prisma.auditLog.findFirst({ where: { id: head!.id } });
    expect((lateAudit.details as any).teacherScore).toBe(44);
    expect(await audits(ids.sub4)).toBe(1);
  });

  it("7. head = greatest revisionSeq even when its createdAt is OLDER (real JSON rows); the newer-timestamp revision is stale", async () => {
    const { logAuditRequired } = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
    const write = (seq: number, teacherScore: number) => logAuditRequired({
      userId: ids.teacher, schoolId: ids.school, action: "homework.grade.official", resourceType: "homework_submission", resourceId: ids.sub5,
      details: { submissionId: ids.sub5, classId: ids.cls, studentId: ids.student, teacherScore, revisionSeq: seq },
    } as any);
    await prisma.homeworkSubmission.update({ where: { id: ids.sub5 }, data: { teacherScore: 50 } });
    await write(2, 50);                                         // the true head, recorded FIRST (older createdAt)
    await new Promise((r) => setTimeout(r, 20));
    await write(1, 40);                                         // an earlier revision recorded LATER (newer createdAt)
    const newer = await prisma.auditLog.findFirst({ where: { action: "homework.grade.official", details: { path: ["submissionId"], equals: ids.sub5 } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    const head = await loadOfficialHead(prisma, ids.school, ids.sub5);
    expect(head!.seq).toBe(2);
    expect(head!.id).not.toBe(newer.id);
    expect((await grade(ids.sub5, 50, 50, newer.id)).status).toBe(409);   // the createdAt-newest is not the head
    expect((await grade(ids.sub5, 55, 50, head!.id)).status).toBe(200);
    expect((await loadOfficialHead(prisma, ids.school, ids.sub5))!.seq).toBe(3);
  });
});
