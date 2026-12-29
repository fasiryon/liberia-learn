import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { readPastWork } from "@/lib/interactive-labs/v2/pastVersions";
import { initializeLab, restoreOwnSession } from "@/lib/interactive-labs/v2/kernel";
import type { InteractiveLabDefinition, LabState } from "@/lib/interactive-labs/v2/types";
import { isLockedForStudent } from "@/lib/labs/labReview";
import type { LinkedLab } from "@/lib/interactive-labs/v2/writtenQuestions";
import { isVirtualLabsEnabled } from "@/lib/serverFlags";
import { loadStudentEnrollmentScope } from "./enrollmentReadModel";

type Pupil = { id: string; schoolId?: string | null };
/** What the lab page needs to carry on: the saved state, the version of the lab and the revision that the next save must name, and whether the work is closed to changes. */
export type SavedLab = Readonly<{ sessionId: string; labVersion: string; revision: string | null; state: LabState; locked: boolean }>;

/** What the pupil did in a version of the lab that has since been replaced, to read only. */
export type EarlierWork = Readonly<{ sessionId: string; title: string; lastWorkedAt: string | null; checks: readonly { prompt: string; done: boolean }[]; teacherFeedback: string | null }>;

/** The pupil's own earlier work in this lab. It stays readable after they leave the class: it is theirs, and nothing can be changed. */
export async function loadEarlierLabWork(user: Pupil, lab: Lab): Promise<EarlierWork[]> {
  if (!user.schoolId || !isVirtualLabsEnabled()) return [];
  const sessions = await prisma.labSession.findMany({
    where: { studentId: user.id, schoolId: user.schoolId, labId: lab.id },
    select: { id: true, labId: true, studentId: true, schoolId: true, observations: true, teacherFeedback: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 10,
  });
  return sessions.flatMap((session) => {
    const past = session.studentId === user.id && session.schoolId === user.schoolId ? readPastWork(session, lab.version) : null;
    return past ? [{ sessionId: session.id, title: past.lab.title, lastWorkedAt: past.updatedAt, teacherFeedback: session.teacherFeedback ?? null,
      checks: past.lab.checks.map((check) => ({ prompt: check.prompt, done: past.completedChecks.includes(check.id) })) }] : [];
  });
}

type Lab = Pick<InteractiveLabDefinition<LabState>, "id" | "version">;
/**
 * The class of a scheduled lesson that lists this exact lab now. A session row alone proves nothing: the teacher may have
 * taken the lab off the lesson since, or the lab may have a new version. A save asks this again inside its transaction.
 */
export async function lessonClassForLab(db: Pick<Prisma.TransactionClient, "scheduledWork">, schoolId: string, scheduledWorkId: string | null, lab: Lab): Promise<string | null> {
  const work = scheduledWorkId ? await db.scheduledWork.findUnique({ where: { id: scheduledWorkId }, select: { classId: true, suggestedLabs: true, class: { select: { schoolId: true } } } }) : null;
  if (!work || work.class.schoolId !== schoolId || !Array.isArray(work.suggestedLabs)) return null;
  const linked = (work.suggestedLabs as Array<Partial<LinkedLab> | null>).some((entry) => entry?.runtime === "INTERACTIVE_V2" && entry.labId === lab.id && entry.labVersion === lab.version);
  return linked ? work.classId : null;
}

/** The pupil's own Student record, only while labs are switched on, the lesson lists this lab, and the pupil is in the lesson's class. */
export async function studentIdForLab(user: Pupil, scheduledWorkId: string | null, lab: Lab): Promise<string | null> {
  if (!user.schoolId || !isVirtualLabsEnabled()) return null;
  const classId = await lessonClassForLab(prisma, user.schoolId, scheduledWorkId, lab);
  const scope = classId ? await loadStudentEnrollmentScope(user, classId) : null;
  return scope?.classes.some((row) => row.classId === classId) ? scope.studentId : null;
}

/** The newest session a teacher set for this pupil in a class they are still in, or the one asked for. A lab opened from a scheduled lesson carries on only that lesson's session. The caller has already decided that the lab is open to pupils. */
export async function loadSavedLab(user: Pupil, definition: InteractiveLabDefinition<LabState>, only: { sessionId?: string; scheduledWorkId?: string } = {}): Promise<SavedLab | null> {
  if (!user.schoolId || !isVirtualLabsEnabled()) return null;
  const sessions = await prisma.labSession.findMany({
    where: { studentId: user.id, schoolId: user.schoolId, labId: definition.id, scheduledWorkId: only.scheduledWorkId ?? { not: null }, ...(only.sessionId ? { id: only.sessionId } : {}) },
    select: { id: true, studentId: true, schoolId: true, scheduledWorkId: true, observations: true, completedAt: true, score: true, teacherFeedback: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 10,
  });
  for (const session of sessions) {
    if (!(await studentIdForLab(user, session.scheduledWorkId, definition))) continue;
    const saved = session.observations === null ? null : restoreOwnSession(session, definition);
    // Work saved with another version of the lab, or that names another pupil or session, is kept as it is. It is never opened, and never written over.
    if (session.observations !== null && !saved) continue;
    return { sessionId: session.id, labVersion: definition.version, revision: saved?.updatedAt ?? null, state: saved?.state ?? initializeLab(definition), locked: isLockedForStudent(session) };
  }
  return null;
}
