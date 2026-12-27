import { NextRequest, NextResponse } from "next/server";
// route-policy: auth=session; scope=record; authority=student-session-enrollment; rationale=practical lab mutations require published runtime and own-school enrolled assignment
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logAudit, logAuditRequired } from "@/lib/audit";
import { isVirtualLabsEnabled } from "@/lib/serverFlags";
import { analyzeLabSession } from "@/lib/ai/lab/labAnalyzer";
import { loadAuthorizedPracticalSessions, studentSessionSummary } from "@/lib/student/labEligibility";
import { isLockedForStudent } from "@/lib/labs/labReview";
import { checkAiRateLimit } from "@/lib/ai/rateLimitGuard";
import { rateLimitExceededResponse } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * POST /api/student/labs/[labId]/session
 * Part 7: Start a virtual lab session for a student.
 * Validates that the student has a pre-created LabSession for this lab.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { labId: string } }
) {
  if (!isVirtualLabsEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const user = await requireRole("STUDENT");
    const { labId } = params;

    if (!user.schoolId) {
      return NextResponse.json({ error: "No school context" }, { status: 400 });
    }

    // Find the existing session created by the teacher link action
    const payload = await req.json().catch(() => null);
    const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId : undefined;
    const [authorized] = await loadAuthorizedPracticalSessions(user, { labId, sessionId });
    const session = authorized?.session;

    if (!session) {
      return NextResponse.json({ error: "No session found for this lab" }, { status: 404 });
    }

    const hasSubmission =
      payload &&
      typeof payload === "object" &&
      payload !== null &&
      (payload.observations !== undefined || payload.conclusions !== undefined);

    if (hasSubmission) {
      const current = await prisma.labSession.findUnique({ where: { id: session.id } });
      if (!current || current.studentId !== user.id || current.schoolId !== user.schoolId) {
        return NextResponse.json({ error: "No session found for this lab" }, { status: 404 });
      }
      if (isLockedForStudent(current) || current.score != null) {
        return NextResponse.json({ error: "Completed or reviewed lab work cannot be resubmitted" }, { status: 409 });
      }
      const rateLimit = await checkAiRateLimit({ userId: user.id, role: user.role,
        schoolId: user.schoolId, endpoint: "/api/student/labs/session/analysis" });
      if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);
      const lab = await prisma.virtualLab.findUnique({ where: { labId } });
      if (!lab) {
        return NextResponse.json({ error: "Lab not found" }, { status: 404 });
      }

      const observations =
        payload && typeof payload.observations === "object" && payload.observations !== null
          ? payload.observations
          : {};
      const conclusions =
        typeof payload?.conclusions === "string"
          ? payload.conclusions
          : JSON.stringify(payload?.conclusions ?? {});

      const analysis = await analyzeLabSession({
        lab: {
          title: lab.title,
          subject: lab.subject,
          gradeLevel: lab.grade,
          ...(typeof (lab.payload as any)?.labObjective === "string"
            ? { labObjective: (lab.payload as any).labObjective }
            : {}),
          ...(Array.isArray((lab.payload as any)?.analysisQuestions)
            ? { analysisQuestions: (lab.payload as any).analysisQuestions }
            : {}),
          ...(typeof (lab.payload as any)?.connectionToLesson === "string"
            ? { connectionToLesson: (lab.payload as any).connectionToLesson }
            : {}),
        },
        observations,
        conclusions,
        gradeLevel: lab.grade,
        schoolId: user.schoolId,
        studentId: user.id,
      });

      // AT-R-LAB: the AI outcome is never learner attainment here. A withheld analysis has no score; a model
      // suggestion is kept only as a PROVISIONAL, AI-scored note inside aiAnalysis. labSession.score stays empty until
      // a teacher reviews (PATCH /api/teacher/labs/sessions/[sessionId]), and no lab performance event is recorded
      // from an AI analysis.
      // Reuse the current runtime/enrollment authority after the external work.
      if (!(await loadAuthorizedPracticalSessions(user, { labId, sessionId: session.id })).length) {
        return NextResponse.json({ error: "No session found for this lab" }, { status: 404 });
      }
      const assignedWork = await prisma.scheduledWork.findUnique({
        where: { id: current.scheduledWorkId ?? "" }, select: { classId: true },
      });
      if (!assignedWork) return NextResponse.json({ error: "No assigned work found" }, { status: 404 });
      const completedSession = await prisma.$transaction(async (tx) => {
          const changed = await tx.labSession.updateMany({
            where: { id: session.id, studentId: user.id, schoolId: user.schoolId,
              scheduledWorkId: current.scheduledWorkId, completedAt: null, score: null,
              student: { role: "STUDENT", schoolId: user.schoolId, student: { is: { deletedAt: null,
                enrollments: { some: { classId: assignedWork.classId, Class: { schoolId: user.schoolId } } },
              } } },
            },
            data: {
              startedAt: current.startedAt ?? new Date(),
              completedAt: new Date(),
              observations,
              conclusions,
              aiAnalysis: analysis,
            },
          });
          if (changed.count !== 1) throw Object.assign(new Error("Lab work is completed, reviewed, or no longer available"), { status: 409 });
          const updated = await tx.labSession.findUniqueOrThrow({ where: { id: session.id } });
          await logAuditRequired({
        userId: user.id,
        action: "lab.session.complete",
        resourceType: "labSession",
        resourceId: session.id,
        schoolId: user.schoolId,
        details: { labId, analysisStatus: analysis.status, provisionalSuggestedScore: analysis.suggestedScore, scorer: analysis.scoreProvenance?.scorer ?? null },
          }, tx);
          return updated;
      });

      return NextResponse.json({ session: studentSessionSummary(completedSession) });
    }

    // If already started, just return the session
    if (session.completedAt) {
      return NextResponse.json({ session: studentSessionSummary(session) });
    }

    // Update startedAt if this is the first access
    const updated = await prisma.labSession.update({
      where: { id: session.id },
      data: { startedAt: new Date() },
    });

    await logAudit({
      userId: user.id,
      action: "lab.session.start",
      resourceType: "labSession",
      resourceId: session.id,
      schoolId: user.schoolId,
      details: { labId },
    });

    return NextResponse.json({ session: studentSessionSummary(updated) });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Unable to access lab session" },
      { status: err?.status ?? 500 }
    );
  }
}
