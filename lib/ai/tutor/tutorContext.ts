import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import type { SessionUser } from "@/lib/auth";
import { getCanonicalSubjectCode } from "@/lib/curriculum/subjectTaxonomy";
import { stepAllowsTutor } from "@/lib/learner-experience/assistancePolicy";
import { LessonDeliveryError, resolveLessonForHelp, type LessonExperienceDelivery } from "@/lib/lessons/lessonExperienceDelivery";
import type { RetrievedChunk } from "@/lib/ai/rag/retrievalService";
import type { TutorAction, TutorGroundingStrength, TutorIdentity } from "./contextContract";

export type TutorContextPackage = {
  contractVersion: "tutor-context/2";
  schoolId: string;
  learnerScopeKey: string;
  grade: number;
  subject: string | null;
  lesson: { id: string; contentId: string; title: string; version: string; revisionId: string | null } | null;
  unitId: string | null;
  releaseId: string | null;
  experienceId: string | null;
  experienceVersion: string | null;
  sceneId: string | null;
  objectiveIds: string[];
  objectiveStatements: string[];
  allowedRelatedContentIds: string[];
  action: TutorAction;
  sourcePolicy: "LEARNER_PROJECTED_LESSONS_ONLY";
  sources: RetrievedChunk[];
  groundingStrength: TutorGroundingStrength;
  fallbackReason?: string;
  /** Pins safe text as well as revision identity; never reuse a revoked source cache. */
  fingerprint: string;
};

function subject(value: string): string { return getCanonicalSubjectCode(value) ?? value.trim().toUpperCase(); }
function denied(): never { throw Object.assign(new Error("This lesson context is unavailable for your account."), { status: 404 }); }
function stale(): never { throw Object.assign(new Error("This lesson has changed. Reopen it before asking the tutor."), { status: 409 }); }

/** Exclude secret-bearing text rather than creating a competing curriculum projection. */
export function hasRestrictedTutorText(value: string): boolean {
  return /(?:^|\n)\s*#{1,6}\s*(?:answer\s*(?:key|guide)|teacher\s*(?:notes|guide|explanation)|scoring\s*rubric|expected\s*(?:answer|response)|mastery\s*check\s*answers)\b/i.test(value)
    || /["']?(?:answerKey|correctIndex|expectedAnswer|expectedResponse|scoringRubric|teacherNotes)["']?\s*[:=]/i.test(value);
}

export function tutorStrength(sources: RetrievedChunk[]): TutorGroundingStrength {
  const tiers = sources.filter((source) => source.content.trim()).map((source) => source.tutorTier ?? 3);
  return tiers.some((tier) => tier <= 1) ? "STRONG" : tiers.includes(2) ? "MEDIUM" : "WEAK";
}

/** Scope order is deterministic. Semantic scores only order candidates within a tier. */
export function rankTutorSources(sources: RetrievedChunk[], topK = 5): RetrievedChunk[] {
  return [...sources].sort((a, b) => (a.tutorTier ?? 3) - (b.tutorTier ?? 3) || b.rankingScore - a.rankingScore)
    .filter((source) => source.content.trim() && !hasRestrictedTutorText(source.content)).slice(0, topK);
}

type LessonRow = Readonly<{ id: string; schoolId: string | null }>;
function chunk(row: LessonRow, delivery: LessonExperienceDelivery, title: string, content: string, kind: string, suffix = "lesson"): RetrievedChunk {
  return {
    id: `tutor:${row.id}@${delivery.lessonVersion}:${suffix}`, sourceId: row.id, sourceType: "lesson",
    title, content: content.slice(0, 12000), chunkIndex: 0, subject: delivery.subject, grade: delivery.grade,
    schoolId: row.schoolId, scope: row.schoolId ? "SCHOOL" : "GLOBAL", sourceLabel: kind,
    similarity: 0, rankingScore: 0, tutorTier: 0,
    metadata: { version: delivery.lessonVersion, revisionId: delivery.revisionId, learnerProjected: true, kind },
  };
}

function finish(context: Omit<TutorContextPackage, "fingerprint" | "groundingStrength">): TutorContextPackage {
  const sources = rankTutorSources(context.sources);
  return { ...context, sources, groundingStrength: tutorStrength(sources), fingerprint: createHash("sha256").update(JSON.stringify({ ...context, sources })).digest("hex") };
}

/**
 * The first step of a lesson where help is offered, for a caller with no pupil on a step (the answer checks).
 * It grants nothing: resolveTutorContext still decides, and still refuses a lesson that has no such step.
 */
export async function firstStepWithHelp(user: Pick<SessionUser, "id" | "role" | "schoolId">, contentId: string): Promise<string | null> {
  try {
    const { delivery, purposes } = await prisma.$transaction((tx) => resolveLessonForHelp(tx, user, contentId));
    if (delivery.compatibility !== "NATIVE_V2") return null;
    return delivery.scenes.find((step) => stepAllowsTutor(step, purposes.get(step.id)))?.id ?? null;
  } catch (error) {
    if (error instanceof LessonDeliveryError) return null;
    throw error;
  }
}

/**
 * Runs on every request, before the answer cache is read. The lesson comes from the same server check that opens it for
 * the pupil (class, school, approval, exact revision and release), so the helper can never read a lesson the pupil cannot
 * open. This adds the pupil's own grade and subjects, and a step that is not a question. Identifiers cannot widen it.
 */
export async function resolveTutorContext(
  user: Pick<SessionUser, "id" | "role" | "schoolId">,
  identity: TutorIdentity,
  action: TutorAction = "explain",
): Promise<TutorContextPackage> {
  if (user.role !== "STUDENT" || !user.schoolId) denied();
  return prisma.$transaction(async (tx) => {
    const student = await tx.student.findUnique({
      where: { userId: user.id },
      select: { currentGrade: true, deletedAt: true, enrollments: { select: { Class: { select: { subject: true, schoolId: true } } } } },
    });
    if (!student?.currentGrade || student.deletedAt) denied();
    const enrollments = student.enrollments.filter((enrollment) => enrollment.Class.schoolId === user.schoolId);
    const subjects = new Set(enrollments.map((e) => subject(String(e.Class.subject))));
    if (!subjects.size) denied();
    const empty = {
      contractVersion: "tutor-context/2" as const, schoolId: user.schoolId!, learnerScopeKey: createHash("sha256").update(user.id).digest("hex"),
      grade: student.currentGrade, subject: null, lesson: null, unitId: null, releaseId: null, experienceId: null, experienceVersion: null,
      sceneId: null, objectiveIds: [], objectiveStatements: [], allowedRelatedContentIds: [], action,
      sourcePolicy: "LEARNER_PROJECTED_LESSONS_ONLY" as const, sources: [],
    };
    const ref = identity.lessonId ?? identity.contentId;
    if (!ref) {
      if (identity.sceneId || identity.objectiveIds?.length || identity.experienceId || identity.releaseId) denied();
      return finish({ ...empty, fallbackReason: "lesson_context_required" });
    }
    let delivery: LessonExperienceDelivery, purposes: ReadonlyMap<string, string>;
    try {
      ({ delivery, purposes } = await resolveLessonForHelp(tx, user, ref, identity.lessonVersion));
    } catch (error) {
      if (!(error instanceof LessonDeliveryError)) throw error;
      return error.code === "INCOMPATIBLE_VERSION" ? stale() : denied();
    }
    if (delivery.grade !== student.currentGrade || !subjects.has(subject(delivery.subject))) denied();
    if (identity.contentId && identity.contentId !== delivery.lessonId) denied();
    // An older-format lesson has no steps, so nothing says which part is a question. The helper stays closed for all of it.
    if (delivery.compatibility !== "NATIVE_V2") {
      throw Object.assign(new Error("The AI helper does not cover this lesson. Ask your teacher for help."), { status: 403 });
    }
    if (identity.revisionId && identity.revisionId !== delivery.revisionId) stale();
    if (identity.releaseId && identity.releaseId !== delivery.releaseId) stale();
    // A released lesson and its steps share one identity and one version.
    if (identity.experienceId && identity.experienceId !== delivery.lessonId) denied();
    if (identity.experienceVersion && identity.experienceVersion !== delivery.lessonVersion) stale();
    const scene = identity.sceneId ? delivery.scenes.find((candidate) => candidate.id === identity.sceneId) : undefined;
    if (identity.sceneId && !scene) denied();
    // The exact step is required. Leaving it out must not open the whole lesson during a question. Never trust a UI flag.
    const teaches = (step: LessonExperienceDelivery["scenes"][number]) => stepAllowsTutor(step, purposes.get(step.id));
    if (!scene || !teaches(scene)) {
      throw Object.assign(new Error("Tutor help is unavailable for this independent task. Complete it yourself, then return to a learning scene for help."), { status: 403 });
    }
    if (identity.objectiveIds?.some((id) => !scene.objectiveIds.includes(id))) denied();
    const objectiveIds = identity.objectiveIds?.length ? [...new Set(identity.objectiveIds)] : [...scene.objectiveIds];
    const row = await tx.curriculumContent.findUnique({ where: { contentId: delivery.lessonId }, select: { id: true, schoolId: true, unitId: true } });
    if (!row) denied();
    // Only the text of learning steps: never a question, a teaching block, feedback or a key.
    const readable = (step: LessonExperienceDelivery["scenes"][number]) => teaches(step) && !hasRestrictedTutorText(step.content.body);
    const sources: RetrievedChunk[] = [];
    if (readable(scene)) sources.push(chunk(row, delivery, `${delivery.title}: ${scene.title}`, scene.content.body, "Current scene", `scene:${scene.id}`));
    const body = delivery.scenes.filter((step) => readable(step) && (!objectiveIds.length || step.objectiveIds.some((id) => objectiveIds.includes(id))))
      .map((step) => step.content.body).join("\n\n");
    if (body) sources.push(chunk(row, delivery, delivery.title, body, "Current lesson"));
    return finish({ ...empty, subject: delivery.subject,
      lesson: { id: row.id, contentId: delivery.lessonId, title: delivery.title, version: delivery.lessonVersion, revisionId: delivery.revisionId },
      unitId: row.unitId, releaseId: delivery.releaseId, experienceId: delivery.lessonId, experienceVersion: delivery.lessonVersion,
      sceneId: scene.id, objectiveIds, objectiveStatements: delivery.objectives.filter((objective) => objectiveIds.includes(objective.id)).map((objective) => objective.statement), sources,
      ...(!sources.length ? { fallbackReason: "approved_lesson_material_unavailable" } : {}),
    });
  }, { isolationLevel: "RepeatableRead" });
}

export function tutorIdentityFromContext(context: TutorContextPackage): TutorIdentity {
  return context.lesson ? {
    contentId: context.lesson.contentId, lessonVersion: context.lesson.version,
    ...(context.lesson.revisionId ? { revisionId: context.lesson.revisionId } : {}),
    ...(context.experienceId ? { experienceId: context.experienceId, experienceVersion: context.experienceVersion! } : {}),
    ...(context.sceneId ? { sceneId: context.sceneId } : {}), objectiveIds: context.objectiveIds,
    ...(context.releaseId ? { releaseId: context.releaseId } : {}),
  } : {};
}
