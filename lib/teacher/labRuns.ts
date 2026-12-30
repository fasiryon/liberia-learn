import type { PrismaClient } from "@prisma/client";
import { restoreOwnSession } from "@/lib/interactive-labs/v2/kernel";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import { readPastWork } from "@/lib/interactive-labs/v2/pastVersions";
import { buildTeacherSummary } from "@/lib/interactive-labs/v2/summary";
import { isVirtualLabsEnabled } from "@/lib/serverFlags";
import type { LabRun } from "@/lib/teacher/marking";

type Db = Pick<PrismaClient, "scheduledWork" | "labSession" | "virtualLab">;
/** Handed-in homework, with the lesson that owns it. `pupilUserId` is Student.userId: a lab session belongs to a User. */
type HandedIn = { submissionId: string; classId: string; scheduledWorkId: string | null; pupilUserId: string };

/**
 * What the same pupil did in the labs of the same lesson, to read beside their homework answers.
 *
 * It is for reading only. A lab gives no points, and nothing here is a mark: the teacher marks the written answers.
 * The caller must already have decided that this teacher may mark these submissions.
 */
export async function loadLabRuns(db: Db, schoolId: string, rows: readonly HandedIn[]): Promise<Map<string, LabRun[]>> {
  const runs = new Map<string, LabRun[]>();
  const linked = rows.filter((row) => row.scheduledWorkId);
  if (!linked.length || !isVirtualLabsEnabled()) return runs;

  const lessons = await db.scheduledWork.findMany({
    where: { id: { in: [...new Set(linked.map((row) => row.scheduledWorkId!))] }, class: { schoolId } },
    select: { id: true, classId: true, suggestedLabs: true },
  });
  const classOf = new Map(lessons.map((lesson) => [lesson.id, lesson.classId])), labsOf = new Map(lessons.map((lesson) => [lesson.id, labIds(lesson.suggestedLabs)]));
  // Homework and lab must hang from one lesson of one class.
  const wanted = linked.filter((row) => classOf.get(row.scheduledWorkId!) === row.classId);
  if (!wanted.length) return runs;

  const sessions = await db.labSession.findMany({
    where: { schoolId, scheduledWorkId: { in: [...new Set(wanted.map((row) => row.scheduledWorkId!))] }, studentId: { in: [...new Set(wanted.map((row) => row.pupilUserId))] } },
    select: { id: true, labId: true, studentId: true, scheduledWorkId: true, schoolId: true, observations: true, aiAnalysis: true },
    orderBy: { createdAt: "asc" },
  });
  const unknown = [...new Set(sessions.map((session) => session.labId).filter((id) => !getInteractiveLabDefinition(id)))];
  const titles = new Map(unknown.length ? (await db.virtualLab.findMany({
    where: { labId: { in: unknown }, OR: [{ schoolId: null }, { schoolId }] }, select: { labId: true, title: true },
  })).map((lab) => [lab.labId, lab.title]) : []);

  for (const row of wanted) {
    const own = sessions.filter((session) => session.schoolId === schoolId && session.scheduledWorkId === row.scheduledWorkId && session.studentId === row.pupilUserId
      && labsOf.get(row.scheduledWorkId!)!.includes(session.labId));
    if (own.length) runs.set(row.submissionId, own.map((session) => summarise(session, titles.get(session.labId))));
  }
  return runs;
}

/** The labs that the lesson itself lists (ScheduledWork.suggestedLabs). Linking a lab to a lesson adds it there. */
const labIds = (listed: unknown): unknown[] => Array.isArray(listed) ? listed.map((lab) => lab?.labId) : [];

type Session = { id: string; labId: string; studentId: string; schoolId: string; observations: unknown; aiAnalysis: unknown };

/** Tasks this pupil did right in this session at any time. Starting the lab again clears the lab, but the server keeps the record of each right answer. */
function everDone(session: Session, labVersion: string): Set<string> {
  const kept = (session.aiAnalysis as { interactiveLabEvidence?: unknown } | null)?.interactiveLabEvidence, start = `${session.id}:`;
  return new Set((Array.isArray(kept) ? kept : []).filter((item) => item?.performance?.correct === true && item.learner?.studentUserId === session.studentId && item.schoolId === session.schoolId
    && item.activity?.activityId === session.labId && item.activity.activityVersion === labVersion && typeof item.attemptId === "string" && item.attemptId.startsWith(start)).map((item) => item.attemptId.slice(start.length)));
}

function summarise(session: Session, storedTitle?: string): LabRun {
  const definition = getInteractiveLabDefinition(session.labId);
  const title = definition?.title ?? storedTitle ?? "Lab";
  const nothing = { title, lastWorkedAt: null, checks: [], wrongTries: 0 };
  if (session.observations === null) return { ...nothing, state: "not_started" };
  const saved = definition ? restoreOwnSession(session, definition) : null;
  // The saved work names its own pupil, school and session. If they differ from the row, it is not shown as this pupil's.
  if (!definition || !saved) {
    const past = readPastWork(session, definition?.version);
    if (!past) return { ...nothing, state: "unreadable" };
    const before = everDone(session, past.lab.version);
    return {
      title: past.lab.title, state: past.finished ? "finished" : "started", earlierVersion: true, lastWorkedAt: past.updatedAt, wrongTries: past.retries,
      checks: past.lab.checks.map((check) => {
        const done = past.completedChecks.includes(check.id);
        return { prompt: check.prompt, done, ...(!done && before.has(check.id) ? { before: true as const } : {}) };
      }),
    };
  }
  const summary = buildTeacherSummary(definition.checks, saved);
  const at = new Date(saved.updatedAt), ever = everDone(session, definition.version);
  return {
    title, state: summary.status === "COMPLETED" ? "finished" : "started",
    lastWorkedAt: Number.isNaN(at.getTime()) ? null : at.toISOString(),
    checks: definition.checks.map((check) => {
      const done = saved.completedChecks.includes(check.id);
      return { prompt: check.prompt, done, ...(!done && ever.has(check.id) ? { before: true as const } : {}) };
    }),
    wrongTries: summary.retries,
  };
}
