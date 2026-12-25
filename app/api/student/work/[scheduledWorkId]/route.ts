// route-policy: auth=session; scope=record; authority=student-enrolled-in-the-scheduled-work-class; rationale=returns one scheduled lesson to the enrolled learner through the learner-safe projection; rubrics, answer keys and hidden test cases stay server-side
import { NextRequest, NextResponse } from "next/server";
import { head } from "@vercel/blob";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { selectStudentLessonAudioText } from "@/lib/curriculum/studentLessonProjection";
import { learnerAudioParts } from "@/lib/audio/narrationCheck";
import { isLessonAudioIntegrityCurrent } from "@/lib/audio/lessonAudioIntegrity";
import { resolveLessonTitle } from "@/lib/lessons/resolveLessonTitle";
import { logProductSignal } from "@/lib/autonomous/signals/productSignalService";
import { signHero, signInlineIllustrations } from "@/lib/media/blobStorage";
import type { HeroImageMeta, InlineIllustration } from "@/lib/media/types";
import { readMoeAlignmentCodes } from "@/lib/moe/alignmentReader";
import { learnerRowAllowed, learnerScopeAllows, loadLearnerScope } from "@/lib/curriculum/learnerEligibility";
import { classifyScheduledWork, readScheduledWorkDelivery } from "@/lib/content-bundle/persistence/scheduledWork";
import { createPersistentRepositoryReader } from "@/lib/content-bundle/persistence/runtime";

function projectStudentDeliveryProfile(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const exitTicket = source.exitTicket;
  if (!exitTicket || typeof exitTicket !== "object" || Array.isArray(exitTicket)) return null;
  const questions = (exitTicket as Record<string, unknown>).questions;
  if (!Array.isArray(questions)) return null;
  const safeQuestions = questions.flatMap((question) => {
    if (!question || typeof question !== "object" || Array.isArray(question)) return [];
    const item = question as Record<string, unknown>;
    const prompt = typeof item.question === "string" ? item.question.trim() : "";
    if (!prompt) return [];
    return [{
      question: prompt,
      ...(item.type === "mcq" || item.type === "short_answer" ? { type: item.type } : {}),
      ...(Array.isArray(item.choices)
        ? { choices: item.choices.filter((choice): choice is string => typeof choice === "string") }
        : {}),
      ...(typeof item.standardCode === "string" ? { standardCode: item.standardCode } : {}),
    }];
  });
  return { exitTicket: { questions: safeQuestions } };
}

export const dynamic = "force-dynamic";

function utcDayRange(date = new Date()) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return { start, end: new Date(start.getTime() + 86400000) };
}

async function resolveScheduledWorkForStudent(input: {
  lessonRef: string;
  userId: string;
  schoolId: string | null | undefined;
  studentRecordId: string;
}) {
  const { start, end } = utcDayRange();

  // Path 1: direct ScheduledWork ID lookup (legacy hrefs, progress-preserved records)
  const direct = await prisma.scheduledWork.findUnique({
    where: { id: input.lessonRef },
    include: scheduledWorkInclude(input.userId),
  });
  if (direct) return direct;

  // Path 2: stable contentId lookup — used by Today page v1D+ which builds hrefs
  // from CurriculumContent.contentId instead of ScheduledWork.id. This means
  // the lesson URL survives backfill runs that delete and recreate SW records.
  const byContent = await prisma.scheduledWork.findFirst({
    where: {
      contentId: input.lessonRef,
      class: { enrollments: { some: { studentId: input.studentRecordId } } },
      scheduledDate: { gte: start, lt: end },
    },
    orderBy: [{ periodNumber: "asc" }, { startTime: "asc" }],
    include: scheduledWorkInclude(input.userId),
  });
  if (byContent) return byContent;
  const timetableAssignment = await prisma.timetableAssignment.findFirst({
    where: {
      curriculumContentId: input.lessonRef,
      assignedDate: { gte: start, lt: end },
      timetable: {
        schoolId: input.schoolId ?? undefined,
        class: {
          enrollments: { some: { studentId: input.studentRecordId } },
        },
      },
    },
    include: {
      timetable: {
        select: {
          classId: true,
          periodLabel: true,
          startTime: true,
          endTime: true,
          teacherId: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  if (!timetableAssignment?.curriculumContentId) return null;

  const existing = await prisma.scheduledWork.findFirst({
    where: {
      contentId: timetableAssignment.curriculumContentId,
      classId: timetableAssignment.timetable.classId,
      scheduledDate: { gte: start, lt: end },
    },
    orderBy: { createdAt: "asc" },
    include: scheduledWorkInclude(input.userId),
  });
  if (existing) return existing;

  return prisma.scheduledWork.create({
    data: {
      contentId: timetableAssignment.curriculumContentId,
      classId: timetableAssignment.timetable.classId,
      scheduledDate: start,
      createdById: timetableAssignment.timetable.teacherId,
      startTime: timetableAssignment.timetable.startTime,
      endTime: timetableAssignment.timetable.endTime,
      status: "confirmed",
    },
    include: scheduledWorkInclude(input.userId),
  });
}

const APPROVED_CONTENT_STATUSES = new Set(["published", "APPROVED"]);

function scheduledWorkInclude(userId: string) {
  return {
    content: {
      select: {
        id: true,
        contentId: true,
        payload: true,
        schoolId: true,
        teacherCreated: true,
        visibility: true,
        versionId: true,
        curriculumVersion: { select: { status: true } },
        provenance: { select: { lifecycleState: true } },
        subject: true,
        grade: true,
        contentType: true,
        status: true,
        version: true,
        hash: true,
        deliveryProfile: true,
        moeAlignments: true,
        heroImageUrl: true,
        heroImageMeta: true,
        inlineIllustrations: true,
        imageCategory: true,
        audioAssets: {
          orderBy: { generatedAt: "desc" as const },
          take: 1,
          select: {
            id: true,
            storageUrl: true,
            voice: true,
            durationSeconds: true,
            generatedAt: true,
            contentVersion: true,
            status: true,
            estimatedCostUsd: true,
            audioParts: true,
          },
        },
        videoSupplements: {
          where: { status: "APPROVED" },
          orderBy: { approvedAt: "desc" as const },
          take: 1,
          select: {
            id: true,
            title: true,
            description: true,
            storageUrl: true,
            thumbnailUrl: true,
            durationSeconds: true,
            fileSize: true,
            viewCount: true,
            uploadedAt: true,
            teacher: { select: { name: true, schoolId: true } },
          },
        },
      },
    },
    class: {
      select: {
        id: true,
        schoolId: true,
        name: true,
        gradeLevel: true,
        subject: true,
        Teacher: { select: { name: true, schoolId: true } },
        School: { select: { name: true } },
      },
    },
    progress: {
      where: { studentId: userId },
      select: {
        completedAt: true,
        startedAt: true,
        exitTicketScore: true,
        exitTicketResponses: true,
      },
    },
  };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ scheduledWorkId: string }> }
) {
  try {
    const user = await requireRole("STUDENT");
    const { scheduledWorkId } = await params;

    // PERF FIX (Block 26): Parallelize scheduled-work fetch and student lookup.
    // Before: 3 sequential queries (sw → student → enrollment).
    // After:  2 steps — parallel (sw + student) → enrollment.
    // Also: replace `content: true` with explicit select to avoid fetching
    // moeAlignments, deliveryProfile, unitId, status, createdAt (~60% payload reduction).
    const student = await prisma.student.findUnique({ where: { userId: user.id } });

    if (!student) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    const sw = await resolveScheduledWorkForStudent({
      lessonRef: scheduledWorkId,
      userId: user.id,
      schoolId: user.schoolId,
      studentRecordId: student.id,
    });

    if (!sw) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // Preserve legacy approval order; governed authority is resolved independently below.
    if (classifyScheduledWork(sw) === "LEGACY_UNPINNED" && !APPROVED_CONTENT_STATUSES.has(sw.content.status)) {
      return NextResponse.json({ error: "Lesson not found or not yet approved" }, { status: 404 });
    }

    // Tenant isolation
    if (sw.class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const enrollment = await prisma.enrollment.findUnique({
      where: { studentId_classId: { studentId: student.id, classId: sw.classId } },
    });
    if (!enrollment) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (classifyScheduledWork(sw) !== "LEGACY_UNPINNED") {
      const delivery = await readScheduledWorkDelivery(sw, createPersistentRepositoryReader(prisma, sw.class.schoolId), async () => null);
      if (delivery.status !== "RESOLVED") return NextResponse.json({ error: "Governed work unavailable", classification: delivery.classification, diagnostics: "diagnostics" in delivery ? delivery.diagnostics : [] }, { status: 409 });
      if (delivery.learnerProjection.identity.gradeLevel !== sw.class.gradeLevel || delivery.learnerProjection.identity.subject.toLowerCase() !== sw.class.subject.toLowerCase()) return NextResponse.json({ error: "Governed work scope incompatible" }, { status: 409 });
      return NextResponse.json({ scheduledWorkId: sw.id, ...delivery });
    }

    const progress = sw.progress[0];

    if (!learnerRowAllowed(sw.content) || !await learnerScopeAllows(prisma, sw.content, () => loadLearnerScope(prisma, user))) {
      return NextResponse.json({ error: "Lesson not found" }, { status: 404 });
    }

    // Mark as started if not already
    if (!progress) {
      await prisma.studentProgress.create({
        data: { studentId: user.id, scheduledWorkId: sw.id, startedAt: new Date() },
      });
      await logProductSignal({
        schoolId: sw.class.schoolId,
        classId: sw.class.id,
        userId: user.id,
        studentId: student.id,
        actor: { type: "student", id: user.id, role: "STUDENT" },
        target: { type: "scheduledWork", id: sw.id },
        eventType: "lesson.started",
        source: "/api/student/work/[scheduledWorkId]",
        contentId: sw.content.contentId,
        lessonId: sw.id,
        subject: String(sw.content.subject),
        grade: sw.content.grade,
        dedupeKey: `lesson.started:${sw.class.schoolId}:${student.id}:${sw.id}`,
        metadata: {
          classFormat: sw.classFormat ?? "standard",
        },
      });
    }

    const payload = sw.content.payload as any;
    const studentPayload = projectStudentLessonPayload(payload);
    const learnerAudioText = selectStudentLessonAudioText(payload);
    const deliveryProfileSource = (sw.content.deliveryProfile as any) ?? payload?.deliveryProfile ?? null;
    const deliveryProfile = projectStudentDeliveryProfile(deliveryProfileSource);
    const latestAudio = sw.content.audioAssets[0] ?? null;

    // NR-14D: fetch exercises for CS lessons in parallel
    const [rawCodeExercises, rawAILiteracyExercises] =
      sw.content.subject === "COMPUTER_SCIENCE"
        ? await Promise.all([
            prisma.codeExercise.findMany({
              where: { lessonId: sw.content.id },
              select: {
                id: true,
                promptId: true,
                title: true,
                description: true,
                starterCode: true,
                languageId: true,
                testCases: true,
                difficulty: true,
              },
              orderBy: { createdAt: "asc" },
            }),
            prisma.aILiteracyExercise.findMany({
              where: { lessonId: sw.content.id },
              select: {
                id: true,
                promptId: true,
                title: true,
                type: true,
                scenario: true,
                studentPromptInstruction: true,
                rubric: true,
              },
              orderBy: { createdAt: "asc" },
            }),
          ])
        : [[], []];

    // Visible test cases only — hidden cases never sent to client
    const codeExercises = rawCodeExercises.map((ex) => ({
      ...ex,
      testCases: (ex.testCases as Array<{ stdin: string; expectedStdout: string; hidden: boolean }>)
        .filter((tc) => !tc.hidden)
        .map((tc) => ({ stdin: tc.stdin })),
    }));

    // The full rubric (level descriptors, scoring) stays server-side; learners see criteria labels only.
    const aiLiteracyExercises = rawAILiteracyExercises.map(({ rubric: _rubric, ...ex }) => ({
      ...ex,
      rubricCriteria: ((_rubric as { criteria?: Array<{ key: string; label: string; weight: number }> })?.criteria ?? []).map(
        (c) => ({ key: c.key, label: c.label, weight: c.weight })
      ),
    }));
    const audioCurrent =
      latestAudio?.contentVersion === sw.content.version &&
      (latestAudio.status !== "GENERATED" || isLessonAudioIntegrityCurrent(latestAudio.audioParts, learnerAudioText));
    const audioStatus =
      audioCurrent
        ? latestAudio.status
        : latestAudio?.status === "GENERATED"
          ? "STALE"
          : latestAudio?.status ?? "NOT_GENERATED";
    const activeVideo = sw.content.videoSupplements[0] ?? null;

    // Phase 4A: sign hero + inline illustration urls for delivery.
    const [heroSigned, inlineSigned] = await Promise.all([
      signHero(sw.content.heroImageUrl, sw.content.heroImageMeta as HeroImageMeta | null),
      signInlineIllustrations(sw.content.inlineIllustrations as InlineIllustration[] | null),
    ]);

    return NextResponse.json({
      id: sw.id,
      curriculumContentId: sw.content.id,
      contentId: sw.content.contentId,
      contentVersion: sw.content.version,
      contentHash: sw.content.hash ?? null,
      title: resolveLessonTitle({
        payload: studentPayload,
        subject: String(sw.content.subject),
        fallbackTitle: sw.content.contentId,
      }),
      subject: sw.content.subject,
      grade: sw.content.grade,
      contentType: sw.content.contentType,
      body: (studentPayload.body as string | undefined) ?? null,
      bodyStandard: (studentPayload.body_standard as string | undefined) ?? null,
      bodyBlock: (studentPayload.body_block as string | undefined) ?? null,
      objectives: Array.isArray(studentPayload.objectives) ? studentPayload.objectives : [],
      activities: Array.isArray(studentPayload.activities) ? studentPayload.activities : [],
      labs: Array.isArray(studentPayload.labs) ? studentPayload.labs : [],
      pseudoLabs: Array.isArray(studentPayload.pseudoLabs) ? studentPayload.pseudoLabs : [],
      simulationDefinitions: Array.isArray(studentPayload.simulationDefinitions)
        ? studentPayload.simulationDefinitions
        : [],
      threeDLabDefinitions: [],
      durationMins: typeof studentPayload.durationMins === "number" ? studentPayload.durationMins : 45,
      // A teacher identity is projected only for a teacher of this learner's own school.
      teacherName: (sw.class.Teacher?.schoolId === user.schoolId && sw.class.Teacher?.name) || "Teacher",
      schoolName: sw.class.School?.name ?? "School",
      className: sw.class.name,
      classFormat: sw.classFormat ?? "standard",
      audio: latestAudio
        ? {
            ...latestAudio,
            status: audioStatus,
            // A held clip has not been heard by a person yet, so its address stays on the server.
            audioParts: audioStatus === "GENERATED" ? learnerAudioParts(latestAudio.audioParts) : null,
          }
        : { status: "NOT_GENERATED" },
      activeVideo: activeVideo
        ? await (async () => {
            const videoHead = await head(activeVideo.storageUrl);
            const thumbHead = activeVideo.thumbnailUrl ? await head(activeVideo.thumbnailUrl) : null;
            const { teacher, ...video } = activeVideo;
            return {
              ...video,
              storageUrl: videoHead.downloadUrl,
              thumbnailUrl: thumbHead?.downloadUrl ?? null,
              teacherName: (teacher?.schoolId === user.schoolId && teacher?.name) || "Teacher",
              viewCount: activeVideo.viewCount ?? 0,
            };
          })()
        : null,
      deliveryProfile,
      moeAlignments: readMoeAlignmentCodes(sw.content.moeAlignments),
      heroImage: heroSigned,
      inlineIllustrations: inlineSigned,
      imageCategory: sw.content.imageCategory ?? null,
      exitTicketScore: progress?.exitTicketScore ?? null,
      exitTicketResponses: progress?.exitTicketResponses ?? null,
      status: progress?.completedAt ? "completed" : progress?.startedAt ? "in_progress" : "not_started",
      completedAt: progress?.completedAt || null,
      startedAt: progress?.startedAt || null,
      codeExercises,
      aiLiteracyExercises,
      takeawaySummary: typeof studentPayload.takeawaySummary === "string"
        ? studentPayload.takeawaySummary
        : null,
      problemSets: Array.isArray(studentPayload.problemSets)
        ? (studentPayload.problemSets as any[]).map((ps: any) => ({
            id: ps.id,
            sectionId: ps.sectionId,
            label: ps.label ?? null,
            studentPrompt: ps.studentPrompt,
            workingSpace: ps.workingSpace ?? null,
            // answerKey intentionally OMITTED — never sent to students
          }))
        : [],
    });
  } catch (err: any) {
    const status = err?.status || 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}
