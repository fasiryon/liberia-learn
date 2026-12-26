// route-policy: auth=session; scope=tenant; authority=class-teacher-or-school-admin; rationale=lists handed-in work of the caller's own classes, or of the caller's school for an administrator; marks are written only by the existing assignment and homework mark routes
import { NextRequest, NextResponse } from "next/server";
import { legacyAssignmentScoreAuthority } from "@/lib/academic-records/v2/gradeCalculation";
import { approvableMark, suggestedPercent } from "@/lib/assignments/marks";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadOfficialRevisions } from "@/lib/gam/officialRevision";
import { assignmentWork, homeworkWork } from "@/lib/gam/seenWork";
import { answerTexts, questionTexts } from "@/lib/homework/questions";
import { loadLabRuns } from "@/lib/teacher/labRuns";
import type { MarkingRow } from "@/lib/teacher/marking";

export const dynamic = "force-dynamic";

const TO_MARK = 200, MARKED = 50;
const CLASS = { select: { id: true, name: true, subject: true } } as const;
const STUDENT = { select: { id: true, userId: true, user: { select: { name: true } } } } as const;
const suggestion = (row: { aiGrade: number | null; aiRationale?: string | null }, points: number, comment: string | null): MarkingRow["suggestion"] => {
  const percent = suggestedPercent(row);
  return percent === null ? null : { percent, mark: approvableMark(row, points), reason: row.aiRationale || null, comment };
};

export async function GET(req: NextRequest) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) return NextResponse.json({ error: "School context required" }, { status: 400 });
    const marked = req.nextUrl.searchParams.get("view") === "marked";
    const Class = { schoolId: user.schoolId, ...(user.role === "ADMIN" ? {} : { teacherId: user.id }) };
    const limit = marked ? MARKED : TO_MARK, order = marked ? "desc" as const : "asc" as const;

    const [assignments, homework] = await Promise.all([
      prisma.assignmentSubmission.findMany({
        // A mark that only the software gave still waits for the teacher.
        where: { Assignment: { Class }, turnedInAt: { not: null }, ...(marked ? { score: { not: null } } : { teacherApproved: false, OR: [{ score: null }, { gradedBy: null }, { autoReleasedAt: { not: null } }] }) },
        include: { Student: STUDENT, Assignment: { select: { id: true, title: true, description: true, points: true, dueAt: true, Class: CLASS } } },
        orderBy: { turnedInAt: order }, take: limit + 1,
      }),
      prisma.homeworkSubmission.findMany({
        where: { Homework: { Class }, teacherScore: marked ? { not: null } : null },
        include: { Student: STUDENT, Homework: { select: { id: true, title: true, instructions: true, questions: true, dueAt: true, scheduledWorkId: true, Class: CLASS } } },
        orderBy: { submittedAt: order }, take: limit + 1,
      }),
    ]);
    const revisions = await loadOfficialRevisions(prisma as any, user.schoolId, homework.map((row) => row.id));
    const labRuns = await loadLabRuns(prisma, user.schoolId, homework.map((row) => ({ submissionId: row.id, classId: row.Homework.Class.id, scheduledWorkId: row.Homework.scheduledWorkId, pupilUserId: row.Student.userId })));

    const common = (row: { id: string; Student: { user: { name: string | null } } }, kind: MarkingRow["kind"], work: { id: string; title: string; dueAt: Date | null; Class: { id: string; name: string; subject: unknown } }, at: Date) => ({
      key: `${kind}:${row.id}`, kind, id: row.id, workId: work.id, title: work.title, classId: work.Class.id, className: work.Class.name, subject: String(work.Class.subject),
      pupil: row.Student.user.name?.trim() || "Name not set", handedInAt: at.toISOString(), late: Boolean(work.dueAt && at > work.dueAt),
    });
    const work: MarkingRow[] = [
      ...assignments.filter((row) => (legacyAssignmentScoreAuthority(row) === "TEACHER") === marked).map((row) => ({
        ...common(row, "assignment", row.Assignment, row.turnedInAt!), seenWork: assignmentWork(row), instructions: row.Assignment.description ?? "", points: row.Assignment.points,
        answers: [{ question: null, answer: row.content ?? "" }], unreadable: false,
        mark: marked ? row.score : null, comment: marked ? row.feedback ?? "" : "", saved: { score: row.score }, href: null,
        suggestion: marked ? null : suggestion(row, row.Assignment.points, row.aiFeedback || null),
      })),
      ...homework.map((row) => {
        const questions = questionTexts(row.Homework.questions), answers = answerTexts(row.answers, questions.length);
        return {
          ...common(row, "homework", row.Homework, row.submittedAt), seenWork: homeworkWork(row), instructions: row.Homework.instructions ?? "", points: 100,
          answers: questions.map((question, index) => ({ question, answer: answers[index] })), unreadable: row.answers !== null && !Array.isArray(row.answers), labRuns: labRuns.get(row.id),
          mark: row.teacherScore, comment: row.teacherNotes ?? "", saved: { score: row.teacherScore, revision: revisions.get(row.id) ?? null },
          href: user.role === "TEACHER" ? `/teacher/homework/${row.Homework.id}` : null,
          suggestion: marked ? null : suggestion({ aiGrade: row.aiScore === null ? null : Math.round(row.aiScore) }, 100, null),
        };
      }),
    ].sort((a, b) => (marked ? -1 : 1) * a.handedInAt.localeCompare(b.handedInAt));

    return NextResponse.json({ work: work.slice(0, limit), more: work.length > limit || assignments.length > limit || homework.length > limit });
  } catch (err: any) {
    const status = err?.status ?? 500;
    return NextResponse.json({ error: status === 500 ? "The work could not be loaded." : err.message }, { status });
  }
}
