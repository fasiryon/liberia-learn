// route-policy: auth=session; scope=record; authority=student-own-watch-event; rationale=records telemetry only for the authenticated learner
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";

export const dynamic = "force-dynamic";

// The player rounds its position and the recorder counts whole seconds, so the end can read slightly high.
const END_ROUNDING_SECS = 2;

export async function POST(
  req: Request,
  { params }: { params: { videoId: string } }
) {
  try {
    const user = await requireRole("STUDENT");
    if (!user.schoolId) return NextResponse.json({ error: "School context required" }, { status: 403 });

    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid watch data" }, { status: 400 });
    }
    const { watchedSecs: reportedSecs, totalSecs: reportedTotal } = body as Record<string, unknown>;
    if (typeof reportedSecs !== "number" || !Number.isSafeInteger(reportedSecs) || reportedSecs < 0 ||
        (reportedTotal !== undefined && (typeof reportedTotal !== "number" || !Number.isSafeInteger(reportedTotal) || reportedTotal <= 0))) {
      return NextResponse.json({ error: "Invalid watch data" }, { status: 400 });
    }

    const video = await prisma.lessonVideo.findUnique({
      where: { id: params.videoId },
      select: { id: true, status: true, isActive: true, schoolId: true, durationSeconds: true },
    });

    if (!video || video.status !== "APPROVED" || !video.isActive || video.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const totalSecs = video.durationSeconds;
    if (totalSecs <= 0 || reportedSecs > totalSecs + END_ROUNDING_SECS) {
      return NextResponse.json({ error: "Invalid watch data" }, { status: 400 });
    }
    const watchedSecs = Math.min(reportedSecs, totalSecs);
    // A reported position is telemetry, not academic completion evidence.
    // Canonical metadata determines its bounds; the client cannot set duration.
    await prisma.$transaction(async (tx) => {
      await tx.videoWatchEvent.createMany({
        skipDuplicates: true,
        data: [{
        videoId: params.videoId,
        studentId: user.id,
        watchedSecs,
        totalSecs,
        completedAt: null,
        }],
      });
      const where = { videoId: video.id, studentId: user.id };
      await tx.videoWatchEvent.updateMany({ where, data: { totalSecs } });
      await tx.videoWatchEvent.updateMany({ where: { ...where, watchedSecs: { lt: watchedSecs } }, data: { watchedSecs } });
      const completion = await tx.videoWatchEvent.updateMany({
        where: { ...where, completedAt: null, watchedSecs: { gte: Math.ceil(totalSecs * 0.9) } },
        data: { completedAt: new Date() },
      });
      if (completion.count > 0) await tx.lessonVideo.update({
        where: { id: video.id }, data: { viewCount: { increment: 1 } },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
