import { NextRequest, NextResponse } from "next/server";
// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=server-scored provisional practice receipts require current learner/school and sealed served context; no mastery admission
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAdaptiveEngineEnabled } from "@/lib/serverFlags";
import { openAdaptivePracticeSession, scoreAdaptiveAnswers } from "@/lib/adaptive/practiceSession";
import { findPracticeReceipt, practiceAnswersFingerprint, practiceReceiptResponse, recordPracticeReceipt } from "@/lib/adaptive/practiceHistory";
import { handleApiError } from "@/lib/errors/apiErrorHandler";

export const dynamic = "force-dynamic";

type SubmitBody = {
  strandCode?: string; practiceSetId?: string; answers?: number[];
  correctAnswers?: number[]; // Legacy compatibility only. Never authoritative.
  durationSeconds?: number; aiAssistUsed?: boolean; attempts?: number;
};

export async function POST(req: NextRequest) {
  try {
    if (!isAdaptiveEngineEnabled()) return NextResponse.json({ error: "adaptive_engine_disabled" }, { status: 404 });
    const user = await requireRole("STUDENT");
    if (!user.schoolId) return NextResponse.json({ error: "school_context_required" }, { status: 403 });
    const student = await prisma.student.findFirst({ where: { userId: user.id, deletedAt: null,
      user: { schoolId: user.schoolId, role: "STUDENT" } }, select: { id: true } });
    if (!student) return NextResponse.json({ error: "student_not_found" }, { status: 404 });
    const body = await req.json().catch(() => null) as SubmitBody | null;
    if (typeof body?.strandCode !== "string" || !body.strandCode.trim() ||
        typeof body.practiceSetId !== "string" || !body.practiceSetId.trim() || body.practiceSetId.length > 200 ||
        !Array.isArray(body.answers) || body.answers.length === 0 || body.answers.length > 100 ||
        body.answers.some(answer => !Number.isSafeInteger(answer) || answer < 0)) {
      return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
    }
    const scope = { userId: user.id, schoolId: user.schoolId, studentId: student.id };
    const fingerprint = practiceAnswersFingerprint(body.practiceSetId, body.strandCode, body.answers);
    const previous = await findPracticeReceipt(scope, body.practiceSetId, body.strandCode, fingerprint);
    if (previous) return NextResponse.json(practiceReceiptResponse(previous, true));
    const session = openAdaptivePracticeSession(req.cookies.get("adaptive_practice_session")?.value ?? "", user.id, body.practiceSetId);
    if (!session || session.strandCode !== body.strandCode) return NextResponse.json({ error: "adaptive_practice_session_invalid_or_expired" }, { status: 400 });
    if (session.context.schoolId !== user.schoolId) return NextResponse.json({ error: "practice_school_context_changed" }, { status: 403 });
    if (body.answers.length !== session.correctIndices.length || body.answers.some((answer, index) => answer >= session.optionCounts[index])) {
      return NextResponse.json({ error: "invalid_answer" }, { status: 400 });
    }
    const { score } = scoreAdaptiveAnswers(body.answers, session.correctIndices);
    // Preserve e3fc5471: unbound practice never writes StudentAdaptiveAttempt,
    // mastery, assessment evidence, grades or progression. This is an immutable
    // provisional receipt used only for subsequent practice difficulty advice.
    const result = await recordPracticeReceipt({ scope, session, score, fingerprint });
    return NextResponse.json(practiceReceiptResponse(result.receipt, result.replayed));
  } catch (error) {
    return handleApiError(error);
  }
}
