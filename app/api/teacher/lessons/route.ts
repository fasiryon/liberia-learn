// route-policy: auth=session; scope=tenant; authority=teacher-class; rationale=requires teacher role and canonical class ownership before saving a lesson or deferring its embeddings
import { deferLessonEmbedding } from "@/lib/ai/rag/embeddingDeferral";
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteCurriculumContentRagChunks,
} from "@/lib/ai/rag/ragIngestionService";
import { requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { canEditLesson, LESSON_RECORD_SELECT } from "@/lib/teacher/lessonAccess";
import {
  buildTeacherContentId,
  getTeacherClassOrThrow,
  inferClassGrade,
} from "@/lib/teacher/lessonAuthoring";
import { enqueueJob, isQueueConfigured, JobType } from "@/lib/queue";
import { isTeacherGenerationEnabled } from "@/lib/serverFlags";
import { logger } from "@/lib/logger";
import { enqueueCourseThumbnailGeneration } from "@/lib/courses/courseThumbnailQueue";
import {
  createCurriculumContent,
  provenanceWritersEnabled,
  updateCurriculumContent,
} from "@/lib/curriculum/mutations/repository";
import { isNativeCurriculumV2Payload } from "@/lib/curriculum/v2/contract";
import { appendCurriculumGovernanceEvent } from "@/lib/curriculum/mutations/governanceWriter";

const TEACHER_SUBJECTS = [
  "MATH",
  "SCIENCE",
  "LITERACY",
  "SOCIAL_STUDIES",
  "ENGLISH",
  "CS",
  "ENGINEERING_FOUNDATIONS",
  "CIVICS",
] as const;

const SaveLessonSchema = z.object({
  classId: z.string().min(1),
  title: z.string().trim().min(3).max(200),
  content: z.string().trim().min(50).max(12000),
  // Left out when the teacher wrote none. The lesson then says nothing about them; no value is made up.
  assessmentQuestions: z.array(z.string().trim().min(3).max(500)).max(10).optional(),
  estimatedMinutes: z.number().int().min(15).max(180).optional(),
  status: z.enum(["draft", "published"]),
  standardCode: z.string().trim().min(1).max(100).optional(),
  contentId: z.string().trim().min(1).optional(),
  // wave4b: teacher-chosen subject/grade override the class-derived defaults
  subject: z.enum(TEACHER_SUBJECTS).optional(),
  grade: z.number().int().min(1).max(12).optional(),
  learningObjectives: z.array(z.string().trim().min(1).max(300)).max(8).optional(),
  generationLineage: z.object({
    generatorName: z.string().min(1),
    generatorVersion: z.string().min(1),
    aiProvider: z.string().min(1),
    aiModel: z.string().min(1),
    generatedAt: z.string().datetime(),
    generationCorrelationId: z.string().uuid(),
    primaryPromptKey: z.string().min(1),
    primaryPromptVersion: z.string().min(1),
    primaryPromptHash: z.string().regex(/^[a-f0-9]{64}$/),
  }).optional(),
});

function teacherGenerationDisabledResponse() {
  return NextResponse.json(
    { error: "teacher_generation_disabled" },
    { status: 503 }
  );
}

function isTeacherGenerationDisabled() {
  if (!isTeacherGenerationEnabled()) {
    return true;
  }
  return false;
}

async function runBestEffortAiWork(
  recordId: string,
  contentId: string,
  status: string,
  actor: { userId: string; schoolId: string | null }
) {
  const queueConfigured = isQueueConfigured();

  if (queueConfigured) {
    try {
      const accepted = await enqueueJob(JobType.GENERATE_EMBEDDINGS, {
        lessonId: recordId,
        contentId,
      });
      // A rejected send is deferred (no inline paid embedding).
      if (!accepted) throw new Error("Queue did not accept the embedding job");
    } catch {
      // Founder DEFER 2026-11-13: no paid inline embedding while the queue is unavailable.
      await deferLessonEmbedding({
        lessonId: recordId,
        contentId: contentId,
        actorUserId: actor.userId,
        schoolId: actor.schoolId ?? null,
        source: "teacher.lessons",
        removeStaleChunks: true,
      });
    }
  } else {
    // Founder DEFER 2026-11-13 / Atlas R3 P2-1: no queue configured is not a licence for inline paid embedding.
    await deferLessonEmbedding({
      lessonId: recordId,
      contentId: contentId,
      actorUserId: actor.userId,
      schoolId: actor.schoolId ?? null,
      source: "teacher.lessons",
      reason: "QUEUE_NOT_CONFIGURED",
      removeStaleChunks: true,
    });
  }

  if (status === "published") {
    // Chunk sync embeds chunks (paid provider). Under DEFER it never runs inline; the deferral above already
    // removed stale chunks, and a later authorized recovery rebuilds them.
    return;
  }

  try {
    await deleteCurriculumContentRagChunks(recordId);
  } catch (cleanupError) {
    logger.warn("[RAG] Best-effort teacher lesson cleanup failed", { error: cleanupError });
  }
}

export async function POST(req: NextRequest) {
  const traceId = randomUUID();

  try {
    if (isTeacherGenerationDisabled()) {
      return teacherGenerationDisabledResponse();
    }
    const user = await requireRole("TEACHER");
    const body = SaveLessonSchema.parse(await req.json());
    const classRecord = await getTeacherClassOrThrow(user.id, body.classId);

    const standard =
      body.standardCode != null
        ? await prisma.standard.findUnique({
            where: { code: body.standardCode },
            select: { code: true, description: true },
          })
        : null;

    const writersEnabled = provenanceWritersEnabled();
    if (body.status === "published" && !writersEnabled) {
      return NextResponse.json(
        { error: "P2A_PROVENANCE_AUTHORITY_REQUIRED" },
        { status: 409 },
      );
    }
    const payload = {
      title: body.title,
      body: body.content,
      ...(body.assessmentQuestions ? { assessmentQuestions: body.assessmentQuestions } : {}),
      ...(body.estimatedMinutes ? { estimatedMinutes: body.estimatedMinutes } : {}),
      approvalStatus: "DRAFT",
      createdByRole: "TEACHER",
      createdByUserId: user.id,
      standardCode: body.standardCode ?? null,
      metadata: {
        generatedAt: new Date().toISOString(),
        subject: classRecord.subject,
        generationMethod: "ai_teacher_cocreation",
      },
    };

    const classGrade = body.grade ?? inferClassGrade(classRecord.enrollments);
    if (classGrade == null) {
      return NextResponse.json(
        { error: "Unable to determine class grade level from enrolled students" },
        { status: 400 }
      );
    }

    const updateData = {
      title: body.title,
      grade: classGrade,
      subject: body.subject ?? classRecord.subject,
      contentType: "lesson",
      status: "draft",
      version: new Date().toISOString().slice(0, 10),
      payload: payload as any,
      moeAlignments: standard
        ? ([{ code: standard.code, description: standard.description }] as any)
        : ([] as any),
      teacherCreated: true,
      // wave4-fix: editedById drives "My Lessons", fork ownership, and the
      // teacherAuthorName badge; schoolId drives school_wide visibility.
      editedById: user.id,
      schoolId: user.schoolId ?? null,
      learningObjectives: (body.learningObjectives ?? []) as any,
    };

    const existing =
      body.contentId != null
        ? await prisma.curriculumContent.findUnique({
            where: { contentId: body.contentId },
            select: LESSON_RECORD_SELECT,
          })
        : null;

    if (existing && !canEditLesson(user, existing)) {
      return NextResponse.json(
        { error: "You can only update your own generated lesson" },
        { status: 403 }
      );
    }
    // This form knows only title and text. On a lesson made of steps, its save would take the steps away.
    if (existing && isNativeCurriculumV2Payload(existing.payload)) {
      return NextResponse.json(
        { error: "This lesson is made of steps. Saving from this page would remove them, so nothing was changed." },
        { status: 409 }
      );
    }
    // What this save does not mention stays as it was.
    const stored = (existing?.payload ?? {}) as Record<string, unknown>;
    const kept = Object.fromEntries(["copiedByUserId", "assessmentQuestions", "estimatedMinutes"].filter((name) => stored[name] != null).map((name) => [name, stored[name]]));
    updateData.payload = { ...kept, ...payload } as any;

    const lineage = body.generationLineage;
    const governed = existing
      ? await updateCurriculumContent(
          { contentId: body.contentId! },
          updateData,
          {
            revisionKind: "HUMAN_EDIT",
            originKind: lineage ? "AI_GENERATED" : "HUMAN_AUTHORED",
            actorUserId: user.id,
            authorUserId: user.id,
            requestedCompleteness: lineage ? "VERIFIED" :
              (existing.payload as any)?.metadata?.generationMethod === "ai_teacher_cocreation"
                ? "UNVERIFIED" : "VERIFIED",
            ...(lineage ? { ...lineage, generatedAt: new Date(lineage.generatedAt) } : {}),
            auditAction: "curriculum.revision.teacher_edit",
            auditDetails: { classId: classRecord.id },
            schoolId: user.schoolId ?? null,
            traceId,
            idempotencyKey: `teacher-edit:${traceId}`,
          },
        )
      : await createCurriculumContent(
          {
            contentId: buildTeacherContentId(body.classId, body.title),
            ...updateData,
          },
          {
            revisionKind: "HUMAN_CREATE",
            originKind: lineage ? "AI_GENERATED" : "HUMAN_AUTHORED",
            actorUserId: user.id,
            authorUserId: user.id,
            requestedCompleteness: lineage ? "VERIFIED" : "VERIFIED",
            ...(lineage ? { ...lineage, generatedAt: new Date(lineage.generatedAt) } : {}),
            auditAction: "curriculum.revision.teacher_create",
            auditDetails: { classId: classRecord.id },
            schoolId: user.schoolId ?? null,
            traceId,
            idempotencyKey: `teacher-create:${traceId}`,
          },
        );
    let record = governed.content;

    if (body.status === "published" && writersEnabled) {
      const canPublish = governed.provenance?.provenanceCompleteness === "VERIFIED";
      await appendCurriculumGovernanceEvent({
        contentId: record.contentId,
        revisionId: governed.revision?.id,
        eventType: canPublish ? "APPROVED" : "SUBMITTED",
        schoolSettingPublishesOwn: true,
        actorType: "USER",
        actorUserId: user.id,
        ...(canPublish
          ? { approvalBasis: "SCHOOL_POLICY" as const, reviewAuthority: "SCHOOL" as const }
          : {}),
        reviewerRoleSnapshot: "TEACHER",
        idempotencyKey: `teacher-publish:${traceId}`,
        schoolId: user.schoolId ?? null,
        traceId,
      });
      record = await prisma.curriculumContent.findUniqueOrThrow({ where: { id: record.id } });
    }

    const previousPayload = (existing?.payload ?? {}) as Record<string, unknown>;
    const changedThumbnailInputs =
      !existing ||
      previousPayload.title !== body.title ||
      record.subject !== classRecord.subject ||
      record.grade !== classGrade;
    if (changedThumbnailInputs) {
      await enqueueCourseThumbnailGeneration({
        contentId: record.contentId,
        actorUserId: user.id,
        schoolId: user.schoolId ?? null,
      }).catch((error) => logger.warn("[CANVA] course thumbnail enqueue failed", { error }));
    }

    await runBestEffortAiWork(record.id, record.contentId, record.status, { userId: user.id, schoolId: user.schoolId ?? null });

    let scheduledWorkId: string | null = null;
    if (record.status === "published") {
      const scheduledWork = await prisma.scheduledWork.create({
        data: {
          contentId: record.contentId,
          classId: classRecord.id,
          scheduledDate: new Date(),
          createdById: user.id,
        },
      });
      scheduledWorkId = scheduledWork.id;
    }

    await logAudit({
      userId: user.id,
      action: "teacher.lesson.saved",
      resourceType: "curriculum",
      resourceId: record.contentId,
      schoolId: user.schoolId ?? null,
      traceId,
      details: {
        classId: classRecord.id,
        status: body.status,
        scheduledWorkId,
      },
    });

    return NextResponse.json({
      contentId: record.contentId,
      status: record.status,
      scheduledWorkId,
      className: classRecord.name,
    });
  } catch (error: unknown) {
    return handleApiError(error, {
      route: "/api/teacher/lessons",
      method: req.method,
      requestId: traceId,
    });
  }
}
