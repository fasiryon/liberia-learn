// route-policy: auth=session; scope=record; authority=student-session-ownership-and-governed-release; rationale=interactive lab events are server-validated against the authenticated learner's tenant-bound session and an approved released definition
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import { acceptLabAction, checkpointSession, initializeLab, restoreOwnSession } from "@/lib/interactive-labs/v2/kernel";
import { buildLabEvidence } from "@/lib/interactive-labs/v2/evidence";
import type { LabAction } from "@/lib/interactive-labs/v2/types";
import type { GovernedEvidence } from "@/lib/learning-evidence/evidenceContract";
import { isLockedForStudent } from "@/lib/labs/labReview";
import { isVirtualLabsEnabled } from "@/lib/serverFlags";
import { lessonClassForLab, studentIdForLab } from "@/lib/student/labSession";
import { fromInteractiveLab, isCertifiedStudentLab } from "@/lib/learner-experience/labExperience";
import { MAX_LAB_BATCH } from "@/lib/interactive-labs/v2/saver";

export const dynamic = "force-dynamic";
const MAX_BODY = 60_000;
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Saves what a pupil did, in order. The browser sends actions and never a state: the server repeats them on the state it
 * holds, so a pupil cannot send a finished lab. One batch is saved whole or not at all.
 */
export async function POST(req: NextRequest, { params }: { params: { labId: string } }) {
  try {
    const user = await requireRole("STUDENT"), { schoolId } = user;
    const definition = getInteractiveLabDefinition(params.labId); if (!definition) return no("unknown_lab", 404);
    // Certification already requires an approved lab of this exact version.
    if (!schoolId || !isVirtualLabsEnabled() || !isCertifiedStudentLab(fromInteractiveLab(definition))) return no("lab_unavailable", 404);
    const text = await req.text(); if (text.length > MAX_BODY) return no("batch_too_large", 413);
    let body; try { body = JSON.parse(text); } catch { return no("batch_invalid", 400); }
    // A preview is never a pupil's work, so it is never saved. Internal review has its own harness.
    if (body?.mode === "PREVIEW") return no("preview_not_saved", 422);
    const { sessionId, labVersion, batchId, revision, actions } = body ?? {};
    if (typeof sessionId !== "string" || !sessionId) return no("session_required", 400);
    if (typeof batchId !== "string" || !/^[\w-]{8,64}$/.test(batchId) || !(revision === null || typeof revision === "string") || !Array.isArray(actions) || !actions.length || actions.length > MAX_LAB_BATCH) return no("batch_invalid", 400);
    // Steps from a page of another version mean something else here. An empty session has no saved version to compare, so the batch must say its own.
    if (labVersion !== definition.version) return no("lab_version_changed", 409);
    const where = { id: sessionId, labId: definition.id, studentId: user.id, schoolId };
    const owned = await prisma.labSession.findFirst({ where, select: { scheduledWorkId: true } }); if (!owned) return no("session_scope_invalid", 403);
    // LabSession.studentId is a User id. Learning evidence needs the Student id, and nothing is saved for a pupil who has left the class or a lesson that no longer lists this lab.
    const studentId = await studentIdForLab(user, owned.scheduledWorkId, definition); if (!studentId) return no("session_scope_invalid", 403);

    return await prisma.$transaction(async (tx) => {
      // Two open pages must not both build on the same saved state.
      await tx.$queryRaw`SELECT "id" FROM "LabSession" WHERE "id" = ${sessionId} FOR UPDATE`;
      const session = await tx.labSession.findFirst({ where, select: { id: true, studentId: true, schoolId: true, scheduledWorkId: true, observations: true, aiAnalysis: true, completedAt: true, score: true, teacherFeedback: true } }); if (!session) return no("session_scope_invalid", 403);
      // The lesson may have changed since the check above.
      if (session.scheduledWorkId !== owned.scheduledWorkId || !(await lessonClassForLab(tx, schoolId, session.scheduledWorkId, definition))) return no("session_scope_invalid", 403);
      // Read under the lock, so a teacher's review that lands first always wins (AT-LAB-STUDENT-SCORE).
      if (isLockedForStudent(session)) return no("work_reviewed", 409);
      const stored = restoreOwnSession(session, definition); if (session.observations !== null && !stored) return no("stale_or_corrupt_checkpoint", 409);
      // The answer to an earlier save was lost on the way: it is already stored, so it is not done twice.
      if (stored?.batchId === batchId) return NextResponse.json({ ok: true, revision: stored.updatedAt, mastery: "not_mutated" });
      if ((stored?.updatedAt ?? null) !== revision) return no("newer_work_saved", 409);

      let state = stored?.state ?? initializeLab(definition);
      const evidence: GovernedEvidence[] = [];
      for (const action of actions as LabAction[]) {
        const result = acceptLabAction(definition, state, action); if (result.ok === false) return no(result.reason, 422);
        state = result.state;
        const check = action.type === "check" ? definition.checks.find((candidate) => candidate.id === action.checkId) : null;
        if (action.type === "check" && !check) return no("check_unknown", 422);
        if (check) evidence.push(buildLabEvidence({ definition, check, state, response: (action as { response?: Record<string, unknown> }).response ?? {}, tenantId: schoolId, schoolId, studentId, studentUserId: user.id, sessionId, retryCount: state.retries, hintCount: state.hints }));
      }
      const checkpoint = checkpointSession({ sessionId, labId: definition.id, labVersion: definition.version, learnerId: user.id, tenantId: schoolId, mode: state.mode, completedChecks: state.completedChecks, retries: state.retries, hints: state.hints, state, batchId }, stored?.updatedAt ?? null);
      const analysis = session.aiAnalysis && typeof session.aiAnalysis === "object" && !Array.isArray(session.aiAnalysis) ? session.aiAnalysis as Record<string, unknown> : {};
      const kept = Array.isArray(analysis.interactiveLabEvidence) ? [...analysis.interactiveLabEvidence as Array<Record<string, unknown>>] : [];
      // A pupil may restart the lab and answer again. The first record of each try stays; a repeat neither replaces nor adds to it.
      for (const item of evidence) if (!kept.some((prior) => prior.idempotencyKey === item.idempotencyKey)) kept.push(JSON.parse(JSON.stringify(item)));
      await tx.labSession.update({ where: { id: sessionId }, data: { observations: JSON.parse(JSON.stringify(checkpoint)), ...(evidence.length ? { aiAnalysis: JSON.parse(JSON.stringify({ ...analysis, interactiveLabEvidence: kept })) } : {}) } });
      return NextResponse.json({ ok: true, revision: checkpoint.updatedAt, mastery: "not_mutated" });
    });
  } catch (error) { return no("interactive_lab_event_failed", (error as { status?: number })?.status ?? 500); }
}
