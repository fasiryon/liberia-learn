import { createHash } from "node:crypto";

import type { AssignmentSubmission } from "@prisma/client";

import { logAuditRequired } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";

/** Only work that nobody has graded or approved can be replaced by the student. */
export const PENDING_SUBMISSION = {
  score: null,
  gradedAt: null,
  gradedBy: null,
  teacherApproved: false,
  approvedAt: null,
} as const;

/** Servers' clocks differ a little, and work may be saved while this request runs. Only a time well ahead is a wrong clock. */
const CLOCK_MARGIN_MS = 10 * 60_000;

export type SubmissionRefusal = "graded" | "newer" | "unavailable";

/** Thrown inside the transaction so that a refused submission leaves nothing behind. */
class SubmissionRefused extends Error {
  constructor(readonly refusal: SubmissionRefusal, readonly current: AssignmentSubmission | null) {
    super("submission_refused");
  }
}

/**
 * The one writer for a student's homework text, used online and by offline sync.
 *
 * The conditions are part of the write itself, so work graded or approved a moment earlier is never replaced.
 * New text always clears the AI proposal, which belonged to the old text. `writtenAt` is when the student wrote
 * the work: older work never replaces newer work, and a device clock set in the future counts as now.
 * A stored time more than ten minutes ahead came from a wrong device clock, so it does not count as newer.
 * The caller must already have checked enrollment and assignment targeting.
 */
export async function recordStudentSubmission(input: {
  user: { id: string; schoolId?: string | null };
  assignmentId: string;
  studentId: string;
  /** From the database, for the showcase grade rule. */
  currentGrade: number | null | undefined;
  content: string;
  writtenAt?: Date;
}) {
  const { user, assignmentId, studentId, content } = input;
  const { schoolId } = user;
  if (!schoolId) return { ok: false as const, refusal: "unavailable" as SubmissionRefusal, current: null };
  const now = new Date();
  const written = input.writtenAt?.getTime() ?? Number.NaN;
  const turnedInAt = Number.isFinite(written) && written < now.getTime() ? new Date(written) : now;
  const key = { assignmentId, studentId };

  try {
    const submission = await prisma.$transaction(async (tx) => {
      await tx.assignmentSubmission.createMany({ data: [{ ...key, turnedInAt, content }], skipDuplicates: true });
      const changed = await tx.assignmentSubmission.updateMany({
        where: {
          ...key,
          ...PENDING_SUBMISSION,
          OR: [{ turnedInAt: null }, { turnedInAt: { lte: turnedInAt } }, { turnedInAt: { gt: new Date(now.getTime() + CLOCK_MARGIN_MS) } }],
          Student: { userId: user.id, user: { schoolId } },
          Assignment: { Class: { ...demoGradeClasses(schoolId, input.currentGrade), schoolId, enrollments: { some: { studentId } } } },
        },
        data: { turnedInAt, content, aiGrade: null, aiFeedback: null, aiRationale: null, aiGradedAt: null, autoReleasedAt: null },
      });
      if (changed.count !== 1) {
        const current = await tx.assignmentSubmission.findUnique({ where: { assignmentId_studentId: key } });
        const isPending = current && current.score === null && !current.gradedAt && !current.gradedBy && !current.teacherApproved && !current.approvedAt;
        const refusal: SubmissionRefusal = !current
          ? "unavailable"
          : !isPending
            ? "graded"
            : current.turnedInAt && current.turnedInAt > turnedInAt
              ? "newer"
              : "unavailable";
        throw new SubmissionRefused(refusal, current);
      }
      const current = await tx.assignmentSubmission.findUniqueOrThrow({ where: { assignmentId_studentId: key } });
      await logAuditRequired({
        userId: user.id,
        schoolId,
        action: "assignment.submitted",
        resourceType: "assignment_submission",
        resourceId: current.id,
        details: {
          assignmentId,
          contentHash: createHash("sha256").update(content).digest("hex"),
          turnedInAt: current.turnedInAt?.toISOString() ?? null,
        },
      }, tx);
      return current;
    });
    return { ok: true as const, submission };
  } catch (error) {
    if (error instanceof SubmissionRefused) return { ok: false as const, refusal: error.refusal, current: error.current };
    throw error;
  }
}
