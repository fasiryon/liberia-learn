import { prisma } from "@/lib/db";
import { initializeLab, restoreSession } from "@/lib/interactive-labs/v2/kernel";
import type { InteractiveLabDefinition, LabState } from "@/lib/interactive-labs/v2/types";
import { isLockedForStudent } from "@/lib/labs/labReview";
import { isVirtualLabsEnabled } from "@/lib/serverFlags";
import { loadStudentEnrollmentScope } from "./enrollmentReadModel";

type Pupil = { id: string; schoolId?: string | null };
/** What the lab page needs to carry on: the saved state, the revision that the next save must name, and whether the work is closed to changes. */
export type SavedLab = Readonly<{ sessionId: string; revision: string | null; state: LabState; locked: boolean }>;

/** The pupil's own Student record, only while they are in the class this session's lesson was scheduled for. */
export async function currentStudentId(user: Pupil, scheduledWorkId: string | null): Promise<string | null> {
  const work = scheduledWorkId ? await prisma.scheduledWork.findUnique({ where: { id: scheduledWorkId }, select: { classId: true, class: { select: { schoolId: true } } } }) : null;
  if (!work || !user.schoolId || work.class.schoolId !== user.schoolId) return null;
  const scope = await loadStudentEnrollmentScope(user, work.classId);
  return scope?.classes.some((row) => row.classId === work.classId) ? scope.studentId : null;
}

/** The newest session a teacher set for this pupil in a class they are still in, or the one asked for. A lab opened from a scheduled lesson carries on only that lesson's session. The caller has already decided that the lab is open to pupils. */
export async function loadSavedLab(user: Pupil, definition: InteractiveLabDefinition<LabState>, only: { sessionId?: string; scheduledWorkId?: string } = {}): Promise<SavedLab | null> {
  if (!user.schoolId || !isVirtualLabsEnabled()) return null;
  const sessions = await prisma.labSession.findMany({
    where: { studentId: user.id, schoolId: user.schoolId, labId: definition.id, scheduledWorkId: only.scheduledWorkId ?? { not: null }, ...(only.sessionId ? { id: only.sessionId } : {}) },
    select: { id: true, scheduledWorkId: true, observations: true, completedAt: true, score: true, teacherFeedback: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 10,
  });
  for (const session of sessions) {
    if (!(await currentStudentId(user, session.scheduledWorkId))) continue;
    const saved = session.observations === null ? null : restoreSession(session.observations, definition);
    // Work saved with another version of the lab is kept as it is. It is never opened, and never written over.
    if (session.observations !== null && !saved) continue;
    return { sessionId: session.id, revision: saved?.updatedAt ?? null, state: saved?.state ?? initializeLab(definition), locked: isLockedForStudent(session) };
  }
  return null;
}
