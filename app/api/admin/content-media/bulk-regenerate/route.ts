// route-policy: auth=session; scope=platform; authority=platform-admin; rationale=global content and cost operations require a canonical platform ADMIN before domain work
import { NextResponse } from "next/server";
import { requirePlatformContentAdmin } from "@/lib/auth/platformContentAuthority";
import { prisma } from "@/lib/db";
import { processLessonMedia } from "@/lib/media/processLesson";
import { logAssetGenerationTelemetry } from "@/lib/assets/generationTelemetry";
import { randomUUID } from "crypto";
import { updateCurriculumContent } from "@/lib/curriculum/mutations/repository";

export const dynamic = "force-dynamic";

const APPROVED = ["published", "APPROVED"];
const MAX_BULK = 25; // synchronous cap to avoid function timeouts

export async function POST(req: Request) {
  try {
    const user = await requirePlatformContentAdmin();
    const body = await req.json().catch(() => ({}));
    const subject = String(body?.subject ?? "").toUpperCase();
    const limit = Math.min(MAX_BULK, Math.max(1, parseInt(String(body?.limit ?? "10"), 10) || 10));
    if (!subject) return NextResponse.json({ error: "subject is required" }, { status: 400 });

    const lessons = await prisma.curriculumContent.findMany({
      where: { status: { in: APPROVED }, subject },
      select: { contentId: true, title: true, subject: true, grade: true, payload: true, waecSyllabusTopics: true },
      orderBy: [{ grade: "asc" }],
      take: limit,
    });

    let generated = 0, curated = 0, skipped = 0, failed = 0, cost = 0;
    for (const lesson of lessons) {
      const payload = lesson.payload as any;
      const lessonBody = typeof payload?.body === "string" ? payload.body : payload?.body_standard || "";
      const start = new Date();
      const outcome = await processLessonMedia({
        contentId: lesson.contentId, title: lesson.title, subject: lesson.subject,
        grade: lesson.grade, body: lessonBody, topics: lesson.waecSyllabusTopics,
      });
      const traceId = randomUUID();
      await updateCurriculumContent(
        { contentId: lesson.contentId },
        outcome.update as any,
        {
          revisionKind: "DETERMINISTIC_ENRICHMENT",
          originKind: "DETERMINISTIC_GENERATED",
          actorUserId: user.id,
          generatorName: "processLessonMedia",
          generatorVersion: "1.0.0",
          requestedCompleteness: "VERIFIED",
          auditAction: "curriculum.revision.media_bulk_regenerated",
          idempotencyKey: `media-bulk:${lesson.contentId}:${traceId}`,
          traceId,
          schoolId: user.schoolId ?? null,
        },
      );
      await logAssetGenerationTelemetry({
        provider: outcome.provider ?? "none", model: outcome.category === "PHOTO" ? "curated" : "flux-schnell",
        assetType: "lesson_media_bulk", tenantId: null, route: "admin.content-media.bulk-regenerate",
        startTime: start, endTime: new Date(), success: outcome.status !== "FAILED" && outcome.status !== "PENDING",
        estimatedCostUSD: 0, // Each paid picture was recorded when it was made.
        metadata: { costUSD: outcome.cost, contentId: lesson.contentId, category: outcome.category },
      });
      cost += outcome.cost;
      if (outcome.status === "GENERATED") generated++;
      else if (outcome.status === "CURATED") curated++;
      else if (outcome.status === "SKIPPED") skipped++;
      else failed++;
    }

    return NextResponse.json({ subject, processed: lessons.length, generated, curated, skipped, failed, cost: Number(cost.toFixed(3)) });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status || 500 });
  }
}
