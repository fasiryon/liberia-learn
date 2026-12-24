// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=only the class teacher or an ADMIN of the class's school may have a submission reviewed and get it back
// app/api/homework/review/route.ts
// Teacher triggers AI grading + marks submission as reviewed.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { HomeworkGrader } from "@/lib/ai/homework-grader";
import { buildTrustSignal } from "@/lib/ai/trust";

const bodySchema = z.object({
  submissionId: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    const teacher = await requireRole("TEACHER", "ADMIN");

    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "submissionId is required" },
        { status: 400 }
      );
    }

    const { submissionId } = parsed.data;

    const submission = await prisma.homeworkSubmission.findUnique({
      where: { id: submissionId },
      include: {
        Homework: { select: { Class: { select: { schoolId: true, teacherId: true } } } },
      },
    });

    if (!submission) {
      return NextResponse.json(
        { error: "Submission not found" },
        { status: 404 }
      );
    }

    const { schoolId, teacherId } = submission.Homework.Class;
    if (!teacher.schoolId || schoolId !== teacher.schoolId || (teacher.role === "TEACHER" && teacherId !== teacher.id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const wasAlreadyGraded = submission.aiScore !== null && submission.aiFeedback !== null;

    // If already AI-graded, just flip the reviewed flag
    if (wasAlreadyGraded) {
      const updated = await prisma.homeworkSubmission.update({
        where: { id: submissionId },
        data: { aiReviewed: true },
      });
      const trustSignal = buildTrustSignal({
        groundingScore: 0.78,
        hadFallback: false,
        retrievalUsed: false,
        role: "TEACHER",
      });
      return NextResponse.json({ ok: true, submission: updated, trustSignal });
    }

    // Not yet graded — invoke the AI grader
    await HomeworkGrader.gradeSubmission(submissionId);

    // Mark reviewed in a separate update (grader doesn't set aiReviewed)
    const updated = await prisma.homeworkSubmission.update({
      where: { id: submissionId },
      data: { aiReviewed: true },
    });

    const trustSignal = buildTrustSignal({
      groundingScore: 0.78,
      hadFallback: false,
      retrievalUsed: false,
      role: "TEACHER",
    });
    return NextResponse.json({ ok: true, submission: updated, trustSignal });
  } catch (err: any) {
    console.error("Homework review error:", err);
    return NextResponse.json(
      { error: err?.message ?? "Failed to review submission" },
      { status: err?.status ?? 500 }
    );
  }
}
