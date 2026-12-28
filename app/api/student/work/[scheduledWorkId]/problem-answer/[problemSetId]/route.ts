import { NextRequest, NextResponse } from "next/server";
// route-policy: auth=session; scope=tenant; authority=enrollment-and-release-policy; rationale=answer access requires enrollment and explicit server release state
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeAllows } from "@/lib/demo/gradeRule";
import { mayReleaseStudentAnswer, type StudentAnswerReleasePolicy } from "@/lib/learning-authority/answerRelease";
import { classifyScheduledWork } from "@/lib/content-bundle/persistence/scheduledWork";

export const dynamic = "force-dynamic";

// Serve the answerKey for a specific problemSet to the student.
// Verifies the student has access to this scheduledWork before returning.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ scheduledWorkId: string; problemSetId: string }> }
) {
  try {
    const user = await requireRole("STUDENT");
    const { scheduledWorkId, problemSetId } = await params;

    const student = await prisma.student.findFirst({
      where: { userId: user.id, user: { schoolId: user.schoolId ?? null } },
      select: { id: true, currentGrade: true },
    });
    if (!student) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const sw = await prisma.scheduledWork.findUnique({
      where: { id: scheduledWorkId },
      select: {
        bundleId: true, bundleVersion: true, bundleContentHash: true,
        itemId: true, itemVersion: true, itemKind: true,
        classId: true,
        content: { select: { payload: true, status: true, grade: true } },
        class: { select: { schoolId: true } },
        progress: {
          where: { studentId: user.id },
          select: { completedAt: true },
          take: 1,
        },
      },
    });

    if (!sw || !["published", "APPROVED"].includes(sw.content.status)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    if (sw.class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!demoGradeAllows(sw.class.schoolId, student.currentGrade, sw.content.grade)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const enrollment = await prisma.enrollment.findUnique({
      where: { studentId_classId: { studentId: student.id, classId: sw.classId } },
      select: { id: true },
    });
    if (!enrollment) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (classifyScheduledWork(sw) !== "LEGACY_UNPINNED") return NextResponse.json({ error: "Answers are not available for this work yet" }, { status: 409 });

    const payload = sw.content.payload as {
      problemSets?: Array<{
        id: string;
        answerKey?: string;
        answerRelease?: StudentAnswerReleasePolicy;
      }>;
    } | null;
    const problemSet = payload?.problemSets?.find((ps) => ps.id === problemSetId);

    if (!problemSet || !mayReleaseStudentAnswer({
      role: user.role,
      authenticatedSchoolId: user.schoolId,
      activitySchoolId: sw.class.schoolId,
      enrolled: true,
      completedAt: sw.progress[0]?.completedAt ?? null,
      policy: problemSet.answerRelease,
    })) {
      return NextResponse.json({ error: "Answer not released" }, { status: 403 });
    }

    return NextResponse.json({ answerKey: problemSet.answerKey ?? null });
  } catch (error: any) {
    if (error?.status === 401) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to fetch answer" }, { status: 500 });
  }
}
