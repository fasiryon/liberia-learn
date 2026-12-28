// route-policy: auth=session; scope=platform; authority=platform-admin; rationale=global content and cost operations require a canonical platform ADMIN before domain work
import { NextResponse } from "next/server";
import { requirePlatformContentAdmin } from "@/lib/auth/platformContentAuthority";
import { prisma } from "@/lib/db";
import { processLessonMedia } from "@/lib/media/processLesson";
import { signMediaUrl } from "@/lib/media/blobStorage";
import { logAssetGenerationTelemetry } from "@/lib/assets/generationTelemetry";
import { randomUUID } from "crypto";
import { updateCurriculumContent } from "@/lib/curriculum/mutations/repository";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ contentId: string }> }) {
  try {
    const user = await requirePlatformContentAdmin();
    const { contentId } = await params;
    const lesson = await prisma.curriculumContent.findUnique({
      where: { contentId },
      select: { contentId: true, title: true, subject: true, grade: true, payload: true, waecSyllabusTopics: true },
    });
    if (!lesson) return NextResponse.json({ error: "Lesson not found" }, { status: 404 });

    const payload = lesson.payload as any;
    const body = typeof payload?.body === "string" ? payload.body : payload?.body_standard || "";
    const start = new Date();

    const outcome = await processLessonMedia({
      contentId: lesson.contentId, title: lesson.title, subject: lesson.subject,
      grade: lesson.grade, body, topics: lesson.waecSyllabusTopics,
    });

    const traceId = randomUUID();
    await updateCurriculumContent(
      { contentId },
      outcome.update as any,
      {
        revisionKind: "DETERMINISTIC_ENRICHMENT",
        originKind: "DETERMINISTIC_GENERATED",
        actorUserId: user.id,
        generatorName: "processLessonMedia",
        generatorVersion: "1.0.0",
        requestedCompleteness: "VERIFIED",
        auditAction: "curriculum.revision.media_regenerated",
        idempotencyKey: `media-regenerate:${contentId}:${traceId}`,
        traceId,
        schoolId: user.schoolId ?? null,
      },
    );
    await logAssetGenerationTelemetry({
      provider: outcome.provider ?? "none", model: outcome.category === "PHOTO" ? "curated" : "flux-schnell",
      assetType: "lesson_media_regenerate", tenantId: null, route: "admin.content-media.regenerate",
      startTime: start, endTime: new Date(), success: outcome.status !== "FAILED" && outcome.status !== "PENDING",
      estimatedCostUSD: 0, // Each paid picture was recorded when it was made.
      failureReason: outcome.reason ?? null,
      metadata: { contentId, costUSD: outcome.cost, category: outcome.category, inline: outcome.inlineCount },
    });

    const heroPreview = outcome.update.heroImageUrl
      ? await signMediaUrl(outcome.update.heroImageUrl as string)
      : null;

    return NextResponse.json({ ...outcome, heroPreview });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status || 500 });
  }
}
