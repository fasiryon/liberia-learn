// route-policy: auth=session; scope=tenant; authority=canonical-learner-context; rationale=authenticated role and server-resolved published lesson scope constrain tutor access.
import { TutorIdentitySchema, TutorActionSchema } from "@/lib/ai/tutor/contextContract";
import { resolveTutorContext, tutorIdentityFromContext } from "@/lib/ai/tutor/tutorContext";
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerGroundedQuestion } from "@/lib/ai/rag/groundedAnswerService";
import { checkAiRateLimit } from "@/lib/ai/rateLimitGuard";
import { getRateLimitHeaders, rateLimitExceededResponse } from "@/lib/rateLimit";
import { getAssistantRoleConfig, resolveAllowedMode } from "@/lib/ai/rag/assistantAccess";
import { resolveAssistantAudienceScope } from "@/lib/ai/rag/audienceScope";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import type {
  RetrievalContext,
  RetrievalContextMode,
  RetrievalMode,
} from "@/lib/ai/rag/retrievalService";

const RouteContextModeSchema = z.enum([
  "governance",
  "lesson",
  "homework",
  "learning",
  "support",
  "mixed",
]);

const RequestSchema = z.object({
  question: z.string().trim().min(8).max(1200),
  focusQuestion: z.string().trim().min(1).max(1200).optional(),
  tutorContext: TutorIdentitySchema.optional(),
  tutorAction: TutorActionSchema.optional(),
  subject: z.string().trim().min(1).max(100).optional(),
  grade: z.number().int().min(1).max(12).optional(),
  gradeLevel: z.union([z.string().trim().min(1).max(32), z.number().int()]).optional(),
  pathname: z.string().trim().min(1).max(200).optional(),
  role: z
    .enum(["ADMIN", "TEACHER", "STUDENT", "GUARDIAN", "MOE_OFFICIAL"])
    .optional(),
  mode: z.union([z.enum(["classroom", "policy", "mixed"]), RouteContextModeSchema]).optional(),
  retrievalMode: z.enum(["classroom", "policy", "mixed"]).optional(),
});

function inferModeFromPath(
  pathname: string | undefined,
  role: Awaited<ReturnType<typeof requireUser>>["role"]
): RetrievalContextMode {
  const normalizedPath = pathname?.toLowerCase() ?? "";

  if (normalizedPath.startsWith("/teacher/homework")) {
    return "homework";
  }

  if (normalizedPath.startsWith("/teacher/curriculum")) {
    return "lesson";
  }

  if (normalizedPath.startsWith("/teacher")) {
    return "mixed";
  }

  if (normalizedPath.startsWith("/student")) {
    return "learning";
  }

  if (normalizedPath.startsWith("/guardian")) {
    return "support";
  }

  if (
    normalizedPath.startsWith("/admin") ||
    normalizedPath.startsWith("/moe") ||
    role === "ADMIN" ||
    role === "MOE_OFFICIAL"
  ) {
    return "governance";
  }

  return "mixed";
}

export async function POST(req: NextRequest) {
  const traceId = randomUUID();

  try {
    if (!(await isAiHelperOpen())) {
      return NextResponse.json({ error: "rag_disabled" }, { status: 404 });
    }

    const user = await requireUser();
    // Families have no helper: the page does not offer it, and nothing is searched, answered or counted for them here.
    if (user.role === "GUARDIAN") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const rateLimit = await checkAiRateLimit({
      userId: user.id,
      role: user.role,
      endpoint: "/api/rag/query",
      schoolId: user.schoolId ?? undefined,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit);
    }
    const roleConfig = getAssistantRoleConfig(user.role);
    if (!roleConfig) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    if (!user.schoolId) {
      return NextResponse.json({ error: "schoolId required" }, { status: 400 });
    }

    const body = RequestSchema.parse(await req.json());
    const audienceScope = await resolveAssistantAudienceScope(user, {
      subject: body.subject ?? null,
      grade: body.grade ?? null,
      gradeLevel: body.gradeLevel ?? null,
      invalidSubjectBehavior: "fallback",
    });
    const effectiveRole = roleConfig.role;
    const requestedRetrievalMode =
      body.retrievalMode ??
      (body.mode === "classroom" || body.mode === "policy" || body.mode === "mixed"
        ? body.mode
        : null);
    const effectiveMode = resolveAllowedMode(
      user.role,
      (requestedRetrievalMode as RetrievalMode | null) ?? null
    );
    const contextMode =
      body.mode === "governance" ||
      body.mode === "lesson" ||
      body.mode === "homework" ||
      body.mode === "learning" ||
      body.mode === "support"
        ? body.mode
        : inferModeFromPath(body.pathname, effectiveRole);
    if (!effectiveMode) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const tutorContext = user.role === "STUDENT"
      ? await resolveTutorContext(user, body.tutorContext ?? {}, body.tutorAction ?? "explain")
      : undefined;
    const retrievalContext: RetrievalContext = {
      ...(tutorContext ? { tutorIdentity: tutorIdentityFromContext(tutorContext) } : {}),
      role: effectiveRole,
      mode: contextMode,
      subject: audienceScope.subject,
      gradeLevel:
        audienceScope.gradeLevel ??
        (typeof body.gradeLevel === "number" ? String(body.gradeLevel) : body.gradeLevel ?? null),
    };

    const result = await answerGroundedQuestion({
      question: body.question,
      ...(body.focusQuestion ? { focusQuestion: body.focusQuestion } : {}),
      schoolId: user.schoolId,
      subject: audienceScope.subject,
      grade: audienceScope.grade,
      allowedSubjects: audienceScope.allowedSubjects,
      allowedGrades: audienceScope.allowedGrades,
      mode: effectiveMode,
      role: user.role,
      context: retrievalContext,
      ...(tutorContext ? { tutorContext } : {}),
      usageContext: {
        route: "/api/rag/query",
        userId: user.id,
        studentId: user.role === "STUDENT" ? user.id : null,
      },
    });

    const recorded = await logAudit({
      userId: user.id,
      action: "ai.rag.query.requested",
      resourceType: "rag_query",
      schoolId: user.schoolId,
      traceId,
      details: {
        subject: audienceScope.subject,
        grade: audienceScope.grade,
        mode: effectiveMode,
        contextMode,
        sourceCount: result.sources.length,
        retrievalWeak: result.retrievalWeak,
        groundingScore: result.groundingScore,
        hadFallback: result.hadFallback,
        confidence: result.confidence,
        tutorAction: tutorContext?.action,
        resolvedLessonId: tutorContext?.lesson?.id,
        resolvedSceneId: tutorContext?.sceneId,
        resolvedObjectiveIds: tutorContext?.objectiveIds,
        sourceTiers: tutorContext?.sources.map((source) => ({ id: source.id, tier: source.tutorTier })),
        groundingStrength: result.groundingStrength,
        fallbackReason: result.fallbackReason,
      },
    });
    // Work with help that nobody recorded would later read as work done alone, so no record means no answer.
    if (user.role === "STUDENT" && !recorded) return NextResponse.json({ error: "The AI helper is not available right now. Please try again later." }, { status: 503 });
    return NextResponse.json(result, { headers: getRateLimitHeaders(rateLimit) });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message ?? "Failed to answer query" },
      { status: error instanceof z.ZodError ? 400 : error?.status ?? 500 }
    );
  }
}
