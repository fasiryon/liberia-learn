// route-policy: auth=session; scope=record; authority=maker-in-own-school; rationale=replaces a lesson's paid narration only for the teacher who may change the lesson
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { editRefusal, LESSON_RECORD_SELECT } from "@/lib/teacher/lessonAccess";
import { logAudit } from "@/lib/audit";
import { selectLessonBody } from "@/lib/lessons";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { estimateElevenLabsCostUsd } from "@/lib/elevenlabs";
import { ELEVENLABS_LESSON_VOICE, generateElevenLabsLessonAudio } from "@/lib/lessons/elevenLabsLessonAudio";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: { contentId: string } }
) {
  try {
    const user = await requireRole("TEACHER");

    const lesson = await prisma.curriculumContent.findFirst({
      where: {
        OR: [{ id: params.contentId }, { contentId: params.contentId }],
      },
      select: {
        ...LESSON_RECORD_SELECT,
        title: true,
        grade: true,
        subject: true,
        version: true,
      },
    });

    // The narration belongs to the lesson itself, so whoever may change the lesson may replace it.
    const refusal = editRefusal(user, lesson);
    if (!lesson || refusal) return NextResponse.json(refusal!.body, { status: refusal!.status });

    const payload = lesson.payload as any;
    const studentPayload = projectStudentLessonPayload(payload);
    const bodyText = selectLessonBody(
      {
        body: studentPayload.body as string | undefined,
        body_standard: studentPayload.body_standard as string | undefined,
        body_block: studentPayload.body_block as string | undefined,
      },
      "standard"
    );

    if (!bodyText || bodyText.length < 100) {
      return NextResponse.json({ error: "Lesson has no readable content" }, { status: 422 });
    }

    const narrationText = bodyText;

    const voice = ELEVENLABS_LESSON_VOICE;

    // Nothing is written until the new audio exists, so a failed attempt leaves the current audio playing.
    const { storageUrl, audioParts } = await generateElevenLabsLessonAudio({
      lessonId: lesson.contentId, contentVersion: String(lesson.version), grade: lesson.grade, subject: lesson.subject, text: narrationText, schoolId: user.schoolId, userId: user.id,
    });

    const generated = { status: "GENERATED", storageUrl, generatedAt: new Date(), audioParts, estimatedCostUsd: estimateElevenLabsCostUsd(narrationText) };
    const audio = await prisma.lessonAudio.upsert({
      where: {
        lessonId_contentVersion_voice: {
          lessonId: lesson.contentId,
          contentVersion: lesson.version,
          voice,
        },
      },
      update: generated,
      create: { lessonId: lesson.contentId, contentVersion: lesson.version, voice, ...generated },
    });

    void logAudit({
      action: "lesson.audio.regenerated",
      resourceType: "CurriculumContent",
      resourceId: lesson.contentId,
      userId: user.id,
      schoolId: user.schoolId ?? null,
      details: { voice, charLength: narrationText.length, storageUrl },
    });

    return NextResponse.json({ audioUrl: storageUrl, status: "GENERATED", audio });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message ?? "Audio generation failed" },
      { status: err.status ?? 500 }
    );
  }
}
