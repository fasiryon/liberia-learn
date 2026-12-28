// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=teacher-scores a homework submission and rewrites the student's official Grade for the class, decided by lib/authz/classAuthority class.grade.official (a class-teacher-only function: the class teacher or an ADMIN of the class's school; a TeacherAssignment, same-school membership or a class with no teacher grants a teacher nothing); refused with 403 before any write; the submission, the Grade and logAuditRequired commit in one transaction (AT-GRADE-01-HW, founder D3); the caller states expectedRevision (the id of the submission's head homework.grade.official audit: the greatest revisionSeq, assigned head+1 under the lock, never createdAt; null before the first official mark) and expectedTeacherScore; under a transaction-scoped advisory lock that serializes official writes for the class and student, a stale revision or mark gets 409 MARK_CHANGED with no submission, Grade or audit write, so same-score, A-B-A and notes-only duplicates are refused (founder G-3 requirement and audit-based revision decision 2026-11-05)
import { requireTenant } from "@/lib/tenant"
// app/api/homework/grade/route.ts

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { logAuditRequired } from "@/lib/audit";
import { authorizeClassAccessWithClient, isClassAccessAllowed } from "@/lib/authz/classAuthority";
import { assertLegacyRecordWriteAllowed } from "@/lib/academic-records/demo/legacyGuard";
import { RELOAD_TO_MARK, SeenWork, homeworkStillHolds, homeworkWork, workChangedError } from "@/lib/gam/seenWork";
import { loadOfficialHead } from "@/lib/gam/officialRevision";

export async function POST(req: Request) {
  try {
    const { schoolId } = await requireTenant();
    const user = await requireRole("TEACHER", "ADMIN");
    // FD-2: a Records V2 governed (demo) school never writes an official Grade through this legacy route.
    // 409 RECORDS_V2_GOVERNED with exactly one refusal audit; 503 if that audit cannot be written. Before any read or write.
    await assertLegacyRecordWriteAllowed(schoolId, user.id);

    const body = await req.json();
    const { submissionId, teacherScore, teacherNotes } = body ?? {};
    // The mark the caller saw (null when unmarked). Required: it makes the official write a compare-and-set.
    const expectedTeacherScore = body?.expectedTeacherScore;
    const expectationValid = body != null && "expectedTeacherScore" in body &&
      (expectedTeacherScore === null || (typeof expectedTeacherScore === "number" && Number.isFinite(expectedTeacherScore)));
    // The official revision the caller saw: the id of the latest homework.grade.official audit for this submission.
    const expectedRevision = body?.expectedRevision;
    const revisionValid = body != null && "expectedRevision" in body &&
      (expectedRevision === null || (typeof expectedRevision === "string" && expectedRevision.length > 0 && expectedRevision.length <= 100));

    if (!submissionId || typeof teacherScore !== "number") {
      return NextResponse.json(
        { error: "submissionId and numeric teacherScore are required" },
        { status: 400 }
      );
    }
    if (!revisionValid) {
      return NextResponse.json(
        { error: "expectedRevision is required: null before the first official mark, otherwise the current revision" },
        { status: 400 }
      );
    }
    if (!expectationValid) {
      return NextResponse.json(
        { error: "expectedTeacherScore is required: null when unmarked, otherwise the current mark" },
        { status: 400 }
      );
    }
    // The name of the answers the caller showed. The mark is saved only for those answers.
    const seen = SeenWork.safeParse(body?.seenWork);
    if (!seen.success) {
      return NextResponse.json({ error: RELOAD_TO_MARK }, { status: 400 });
    }
    if (teacherScore < 0 || teacherScore > 100) {
      return NextResponse.json(
        { error: "teacherScore must be between 0 and 100" },
        { status: 400 }
      );
    }

    // Load submission to get classId for the authority check
    const submission = await prisma.homeworkSubmission.findUnique({
      where: { id: submissionId },
      include: { Homework: { select: { classId: true } } },
    });
    if (!submission) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }

    const classId   = submission.Homework.classId;
    const studentId = submission.studentId;

    await prisma.$transaction(async (tx) => {
      // Serialize official writes for this class and student so two submissions cannot overwrite each other's Grade.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`homework-grade:${classId}:${studentId}`}))`;

      // Official-grade authority (Atlas P1): decided HERE, in the same transaction as the Grade and its audit, on locked
      // rows. The account row FOR SHARE must still match the session (role, school); then the class teacher or an ADMIN
      // of the class's school, with the Class row FOR SHARE (authorizeClassAccessWithClient). A revocation that commits
      // first is seen; one that comes later waits for this transaction.
      const account = (await tx.$queryRaw<{ id: string; role: string; schoolId: string | null }[]>`SELECT "id", "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${user.id} FOR SHARE`)[0];
      if (!account || account.role !== user.role || account.schoolId !== schoolId) {
        throw Object.assign(new Error("Forbidden"), { status: 403, code: "FORBIDDEN" });
      }
      // The official grade: the class teacher or an ADMIN of the class's school only (no co-teacher, no other school).
      const decision = await authorizeClassAccessWithClient(tx as any, { id: account.id, role: account.role as any, schoolId }, { classId, fn: "class.grade.official" });
      if (!isClassAccessAllowed(decision)) throw Object.assign(new Error("Forbidden"), { status: 403, code: "FORBIDDEN" });
      const basis = decision.basis;

      // Durable revision fence (Atlas evening P2, R2): the head official audit for this submission, by revisionSeq in
      // serialized write order (never createdAt, which is transaction start), must be the one the caller saw.
      const head = await loadOfficialHead(tx as any, schoolId, submissionId);
      if ((head?.id ?? null) !== expectedRevision) {
        throw Object.assign(new Error("This mark changed since you loaded it. Reload to see the current mark."), { status: 409, code: "MARK_CHANGED" });
      }

      if (homeworkWork(submission) !== seen.data) throw workChangedError();

      // Compare-and-set on the mark and on the answers the caller read. A duplicate, a racing request or new answers
      // find 0 rows.
      const claim = await tx.homeworkSubmission.updateMany({
        where: { id: submissionId, teacherScore: expectedTeacherScore, ...homeworkStillHolds(submission) },
        data: { teacherScore, teacherNotes },
      });
      if (claim.count !== 1) {
        const current = await tx.homeworkSubmission.findUnique({ where: { id: submissionId }, select: { submittedAt: true, answers: true } });
        if (current && homeworkWork(current) !== seen.data) throw workChangedError();
        throw Object.assign(new Error("This mark changed since you loaded it. Reload to see the current mark."), { status: 409, code: "MARK_CHANGED" });
      }

      // Recompute class average -> write Grade row (simple path for Sprint 1)
      const gradedSubs = await tx.homeworkSubmission.findMany({
        where: {
          studentId,
          teacherScore: { not: null },
          Homework: { classId },
        },
        select: { teacherScore: true },
      });

      const existing = await tx.grade.findFirst({ where: { classId, studentId } });
      let newPercent: number | null = null;
      let gradeId: string | null = null;
      if (gradedSubs.length > 0) {
        const avg = gradedSubs.reduce((s, x) => s + (x.teacherScore ?? 0), 0) / gradedSubs.length;
        const percent = Math.round(avg);
        const letter  = percent >= 90 ? "A" : percent >= 80 ? "B" : percent >= 70 ? "C" : percent >= 60 ? "D" : "F";

        if (existing) {
          gradeId = (await tx.grade.update({ where: { id: existing.id }, data: { percent, letter } })).id;
        } else {
          gradeId = (await tx.grade.create({ data: { classId, studentId, percent, letter } })).id;
        }
        newPercent = percent;
      }

      await logAuditRequired(
        {
          userId: user.id,
          schoolId,
          action: "homework.grade.official",
          // The persisted Grade row is the audited resource (Atlas, CoS cycle-14 R10); the submission is in details.
          resourceType: gradeId ? "grade" : "homework_submission",
          resourceId: gradeId ?? submissionId,
          details: {
            basis,
            classId,
            studentId,
            submissionId,
            // Serialized under the advisory lock: the next revision in write order (Atlas R2).
            revisionSeq: (head?.seq ?? 0) + 1,
            previousTeacherScore: expectedTeacherScore,
            teacherScore,
            previousPercent: existing?.percent ?? null,
            newPercent,
          },
        },
        tx
      );
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to save grade",
        ...(["MARK_CHANGED", "WORK_CHANGED", "FORBIDDEN", "RECORDS_V2_GOVERNED", "RECORDS_REFUSAL_AUDIT_UNAVAILABLE"].includes(err?.code) ? { code: err.code } : {}) },
      { status: err?.status ?? 500 }
    );
  }
}
