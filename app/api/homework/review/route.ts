// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=marks a homework submission reviewed and may trigger its AI feedback, decided by lib/authz/classAuthority class.grade.official (the class teacher of the homework's class or an ADMIN of that class's school; same-school membership, a TeacherAssignment or a class with no teacher grants nothing); the account row and the Class row are read FOR SHARE inside the transaction that writes aiReviewed, and when AI grading is needed authority is also decided before the grader call, so a revocation in between leaves the submission unreviewed; FD-2 refuses Records V2 governed demo schools before any read or write
// app/api/homework/review/route.ts
// Teacher triggers AI grading + marks submission as reviewed.
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { HomeworkGrader } from "@/lib/ai/homework-grader";
import { RELOAD_TO_MARK, SeenTurnedInAt, WORK_CHANGED, isWorkSeen, seenTime, workChangedError } from "@/lib/gam/seenWork";
import { buildTrustSignal } from "@/lib/ai/trust";
import { authorizeClassAccessWithClient, isClassAccessAllowed } from "@/lib/authz/classAuthority";
import { assertLegacyRecordWriteAllowed, legacyRecordRefusalResponse } from "@/lib/academic-records/demo/legacyGuard";

const bodySchema = z.object({
  submissionId: z.string().min(1),
  /** The hand-in time of the answers the page showed. Only those answers become reviewed. */
  seenTurnedInAt: SeenTurnedInAt.unwrap(),
});

type Session = { id: string; role: string; schoolId: string | null };
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
const forbidden = () => Object.assign(new Error("Forbidden"), { status: 403, code: "FORBIDDEN" });

/**
 * Class authority, decided on the transaction client: the account row FOR SHARE must still match the session (role,
 * school), then the class teacher or an ADMIN of the class's school, with the Class row FOR SHARE. A revocation that
 * commits first is seen; one that comes later waits for this transaction.
 */
async function assertReviewAuthority(tx: Tx, session: Session, classId: string): Promise<void> {
  const account = (await tx.$queryRaw<{ id: string; role: string; schoolId: string | null }[]>`SELECT "id", "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${session.id} FOR SHARE`)[0];
  if (!account || account.role !== session.role || !session.schoolId || account.schoolId !== session.schoolId) throw forbidden();
  const decision = await authorizeClassAccessWithClient(tx as any, { id: account.id, role: account.role as any, schoolId: session.schoolId }, { classId, fn: "class.grade.official" });
  if (!isClassAccessAllowed(decision)) throw forbidden();
}

const trust = () => buildTrustSignal({ groundingScore: 0.78, hadFallback: false, retrievalUsed: false, role: "TEACHER" });

export async function POST(req: Request) {
  try {
    const teacher = await requireRole("TEACHER", "ADMIN");
    // FD-2: a Records V2 governed (demo) school cannot use this legacy official-grade writer. Before any read or write.
    await assertLegacyRecordWriteAllowed(teacher.schoolId, teacher.id);

    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: typeof body?.submissionId === "string" && body.submissionId ? RELOAD_TO_MARK : "submissionId is required" },
        { status: 400 }
      );
    }

    const { submissionId, seenTurnedInAt } = parsed.data;
    const submittedAt = seenTime(seenTurnedInAt)!;
    const session: Session = { id: teacher.id, role: teacher.role, schoolId: teacher.schoolId ?? null };

    const submission = await prisma.homeworkSubmission.findUnique({
      where: { id: submissionId },
      include: { Homework: { select: { classId: true } } },
    });

    if (!submission) {
      return NextResponse.json(
        { error: "Submission not found" },
        { status: 404 }
      );
    }
    const classId = submission.Homework.classId;

    const markReviewed = () => prisma.$transaction(async (tx) => {
      await assertReviewAuthority(tx, session, classId);
      const claim = await tx.homeworkSubmission.updateMany({ where: { id: submissionId, submittedAt }, data: { aiReviewed: true } });
      return claim.count === 1 ? tx.homeworkSubmission.findUnique({ where: { id: submissionId } }) : null;
    });

    // Before any grading. Authority is decided first, so nobody else learns whether the work changed.
    if (!isWorkSeen(submission.submittedAt, seenTurnedInAt)) {
      await prisma.$transaction(async (tx) => assertReviewAuthority(tx, session, classId));
      throw workChangedError();
    }

    // If already AI-graded, just flip the reviewed flag (authority and write in one transaction).
    if (submission.aiScore !== null && submission.aiFeedback !== null) {
      const updated = await markReviewed();
      if (!updated) throw workChangedError();
      return NextResponse.json({ ok: true, submission: updated, trustSignal: trust() });
    }

    // Not yet graded: decide authority before the AI grader call, so an unauthorised caller triggers no grading.
    await prisma.$transaction(async (tx) => assertReviewAuthority(tx, session, classId));
    await HomeworkGrader.gradeSubmission(submissionId);

    // Mark reviewed, re-deciding authority in the write transaction (grader doesn't set aiReviewed).
    const updated = await markReviewed();
    if (!updated) {
      // The suggestion just saved was for the older answers, so it must not wait beside the new ones.
      await prisma.homeworkSubmission.updateMany({
        where: { id: submissionId, aiReviewed: false, submittedAt: { not: submittedAt } },
        data: { aiScore: null, aiFeedback: Prisma.DbNull },
      });
      throw workChangedError();
    }
    return NextResponse.json({ ok: true, submission: updated, trustSignal: trust() });
  } catch (err: any) {
    const refused = legacyRecordRefusalResponse(err);
    if (refused) return refused;
    if (err?.status === 403) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (err?.code === WORK_CHANGED.code) return NextResponse.json(WORK_CHANGED, { status: 409 });
    console.error("Homework review error:", err);
    return NextResponse.json(
      { error: err?.message ?? "Failed to review submission" },
      { status: err?.status ?? 500 }
    );
  }
}
