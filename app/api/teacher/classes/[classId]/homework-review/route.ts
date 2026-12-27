// route-policy: auth=session; scope=record; authority=class-assessment-review; rationale=GAM G-3 read-only: only the class teacher or a school ADMIN of the class's school (lib/authz/classAuthority class.assessment.review with no subject; homework has no subject binding, so subject-assigned co-teachers are refused with subject_required) reads a bounded, newest-first page of this class's homework submissions; the AI score is returned only as a PROVISIONAL suggestion and the official mark is the teacher score; each row carries its official revision (latest homework.grade.official audit id, the grade route's fence); canGradeOfficial reports class.grade.official; refused with 403 before any submission read; no writes
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { authorizeClassAccess, isClassAccessAllowed } from "@/lib/authz/classAuthority";
import { PROVISIONAL_LABEL, aiFeedbackText, type HomeworkReviewRow } from "@/lib/gam/teacherReview";
import { homeworkWork } from "@/lib/gam/seenWork";
import { loadOfficialRevisions } from "@/lib/gam/officialRevision";

export const dynamic = "force-dynamic";
const MAX_ROWS = 200;
const NO_STORE = { "Cache-Control": "private, no-store" };
const reply = (body: Record<string, unknown>, status: number) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(_req: Request, { params }: { params: { classId: string } }) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const classId = params.classId;
    // Class authority decides before any read: foreign-school, unassigned and subject-less viewers stop here.
    const review = await authorizeClassAccess(user, { classId, fn: "class.assessment.review" });
    if (!isClassAccessAllowed(review)) return reply({ error: "Forbidden", code: "CLASS_ACCESS_DENIED" }, 403);
    const official = await authorizeClassAccess(user, { classId, fn: "class.grade.official" });

    const rows = await prisma.homeworkSubmission.findMany({
      where: { Homework: { classId } },
      orderBy: { submittedAt: "desc" },
      take: MAX_ROWS,
      select: {
        id: true, homeworkId: true, studentId: true, submittedAt: true, answers: true,
        aiScore: true, aiFeedback: true, teacherScore: true, teacherNotes: true,
        Homework: { select: { title: true } },
        Student: { select: { user: { select: { name: true } } } },
      },
    });

    // Official revision per submission (the grade route's fence): latest homework.grade.official audit id.
    const revisions = user.schoolId ? await loadOfficialRevisions(prisma as any, user.schoolId, rows.map((r: any) => r.id)) : new Map<string, string>();

    const submissions: HomeworkReviewRow[] = rows.map((r: any) => ({
      submissionId: r.id,
      homeworkId: r.homeworkId,
      homeworkTitle: r.Homework?.title ?? "Homework",
      studentId: r.studentId,
      studentName: r.Student?.user?.name ?? null,
      submittedAt: new Date(r.submittedAt).toISOString(),
      seenWork: homeworkWork(r),
      ai: typeof r.aiScore === "number" ? { score: r.aiScore, feedback: aiFeedbackText(r.aiFeedback), status: "PROVISIONAL" } : null,
      official: typeof r.teacherScore === "number" ? { score: r.teacherScore, notes: r.teacherNotes ?? null, status: "TEACHER_SCORED" } : null,
      revision: revisions.get(r.id) ?? null,
    }));

    return reply({ classId, provisionalLabel: PROVISIONAL_LABEL, canGradeOfficial: isClassAccessAllowed(official), submissions, page: { limit: MAX_ROWS, complete: rows.length < MAX_ROWS } }, 200);
  } catch (error) {
    const status = (error as { status?: unknown })?.status;
    if (status === 401) return reply({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401);
    if (status === 403) return reply({ error: "Forbidden", code: "FORBIDDEN" }, 403);
    return reply({ error: "Could not load submissions", code: "HOMEWORK_REVIEW_FAILED" }, 500);
  }
}
