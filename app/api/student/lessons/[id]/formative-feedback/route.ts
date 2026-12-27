// route-policy: auth=session; scope=record; authority=student-authorized-curriculum-release; rationale=item-scoped formative feedback for one chosen option of one delivered keyless check, after the unchanged exact-version learner delivery authority; no persistence, score, evidence or mastery
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { LessonDeliveryError, resolveFormativeFeedback } from "@/lib/lessons/lessonExperienceDelivery";
import { assertSameOriginJson, CrossOriginRequestError } from "@/lib/security/sameOrigin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    assertSameOriginJson(request);
    const user = await requireRole("STUDENT");
    const body: unknown = await request.json().catch(() => null);
    const release = await prisma.$transaction((tx) => resolveFormativeFeedback(tx, user, params.id, body), { isolationLevel: "RepeatableRead" });
    return NextResponse.json({ itemId: release.itemId, selectedIndex: release.selectedIndex, matchesKey: release.matchesKey, feedback: release.feedback }, { headers });
  } catch (error) {
    if (error instanceof CrossOriginRequestError) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers });
    if (error instanceof LessonDeliveryError) return NextResponse.json({ error: error.status === 409 ? "INCOMPATIBLE_VERSION" : error.status === 403 ? "FORBIDDEN" : "UNAVAILABLE" }, { status: error.status, headers });
    const status = (error as { status?: number })?.status;
    return NextResponse.json({ error: status === 401 ? "UNAUTHENTICATED" : status === 403 ? "FORBIDDEN" : "UNAVAILABLE" }, { status: status === 401 || status === 403 ? status : 500, headers });
  }
}
