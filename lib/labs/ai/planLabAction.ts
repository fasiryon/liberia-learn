import { logAIInteraction } from "@/lib/ai/interactionLog";
import { routedCompletion } from "@/lib/ai/routedCompletion";
import { getLabDefinition, isValidLabId } from "@/lib/labs/registry";
import {
  buildLabActionPlannerPrompt,
  buildLabActionPlannerSystemPrompt,
  getLabPlannerPromptMetadata,
} from "@/lib/labs/ai/prompts";
import { logger } from "@/lib/logger";
import type { LabAction, LabId, PlannedLabAction } from "@/lib/labs/types";
import { moderateText } from "@/lib/agents/moderation";
import { enqueueEscalation } from "@/lib/agents/escalation";
import { safetyAlert } from "@/lib/agents/safetyAlert";

type PlanLabActionParams = {
  labId: string;
  currentState: unknown;
  studentRequest: string;
  userId?: string | null;
  studentId?: string | null;
  schoolId?: string | null;
  lessonId?: string | null;
  route?: string;
};

function rejected(userFacingMessage: string, reason: string): PlannedLabAction {
  return {
    rejected: true,
    actionType: null,
    userFacingMessage,
    reason,
  };
}

function parsePlannedAction(content: string): PlannedLabAction {
  const parsed = JSON.parse(content) as Partial<PlannedLabAction> & { action?: LabAction };
  if (parsed.rejected === true) {
    return {
      rejected: true,
      actionType: parsed.actionType ?? parsed.action?.type ?? null,
      action: parsed.action,
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : null,
      userFacingMessage:
        typeof parsed.userFacingMessage === "string"
          ? parsed.userFacingMessage
          : "I cannot safely make that change in this lab.",
      reason: typeof parsed.reason === "string" ? parsed.reason : "planner_rejected",
    };
  }

  if (!parsed.action || typeof parsed.action.type !== "string") {
    throw new Error("planned action missing action.type");
  }

  return {
    rejected: false,
    action: parsed.action,
    actionType: parsed.action.type,
    confidence: typeof parsed.confidence === "number" ? parsed.confidence : null,
    userFacingMessage:
      typeof parsed.userFacingMessage === "string"
        ? parsed.userFacingMessage
        : "I planned that lab action.",
    reason: typeof parsed.reason === "string" ? parsed.reason : null,
  };
}

const limitReached = () => rejected("The lab helper has reached its limit for now. You can still use the lab controls yourself.", "ai_limit_reached");

/** A paid call has its own row already. This keeps why its plan was not used, without a second row. */
function noteUnused(labId: string, plan: PlannedLabAction): PlannedLabAction {
  logger.info("[LAB_PLANNER] plan not used", { labId, reason: plan.reason });
  return plan;
}

/** For a request that ended without a call. routedCompletion records each call itself. */
async function logPlannerCall(params: {
  input: PlanLabActionParams;
  labId: string;
  promptVersion?: string | null;
  promptHash?: string | null;
  rejected: boolean;
  reason?: string | null;
  latencyMs: number;
}) {
  await logAIInteraction({
    route: params.input.route ?? "/api/labs/[labId]/plan",
    feature: "labs",
    schoolId: params.input.schoolId ?? null,
    userId: params.input.userId ?? null,
    studentId: params.input.studentId ?? params.input.userId ?? null,
    lessonId: params.input.lessonId ?? null,
    requestType: "lab_action_planner",
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUSD: 0,
    model: null,
    tier: "smart",
    promptKey: "lab.action.planner",
    promptVersion: params.promptVersion ?? null,
    promptHash: params.promptHash ?? null,
    latencyMs: params.latencyMs,
    metadata: {
      labId: params.labId,
      rejected: params.rejected,
      reason: params.reason ?? null,
    },
  });
}

export async function planLabAction(input: PlanLabActionParams): Promise<PlannedLabAction> {
  const startedAt = Date.now();
  let promptVersion: string | null = null;
  let promptHash: string | null = null;
  let result: Awaited<ReturnType<typeof routedCompletion>> | null = null;
  let labIdForLog = input.labId;

  const inputVerdict = await moderateText(input.studentRequest, "input", { audience: "minor", schoolId: input.schoolId });
  if (inputVerdict.verdict !== "SAFE") {
    await enqueueEscalation({
      agentName: "lib.labs.ai.planLabAction",
      userId: input.userId ?? null,
      ...safetyAlert(inputVerdict, "Lab action request flagged unsafe on input moderation", `(lab: ${input.labId})`),
      schoolId: input.schoolId ?? null,
    });
    if (inputVerdict.limitReached) return limitReached();
    return rejected("I can't help with that. If you need support, please talk to your teacher or a trusted adult.", "input_moderation_blocked");
  }

  try {
    if (!isValidLabId(input.labId)) {
      const planned = rejected("That lab is not available yet.", "unknown_lab");
      await logPlannerCall({
        input,
        labId: labIdForLog,
        rejected: true,
        reason: planned.reason,
        latencyMs: Date.now() - startedAt,
      });
      return planned;
    }

    const lab = getLabDefinition(input.labId);
    labIdForLog = lab.id;
    const metadata = getLabPlannerPromptMetadata();
    promptVersion = metadata.version;
    promptHash = metadata.hash;
    const userPrompt = buildLabActionPlannerPrompt({
      lab,
      currentState: input.currentState,
      studentRequest: input.studentRequest,
    });
    const systemPrompt = buildLabActionPlannerSystemPrompt();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      result = await routedCompletion({
        forceSmartTier: true,
        maxTokens: 280,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        aiUsage: {
          route: input.route ?? "/api/labs/[labId]/plan",
          feature: "labs",
          schoolId: input.schoolId ?? null,
          userId: input.userId ?? null,
          studentId: input.studentId ?? input.userId ?? null,
          lessonId: input.lessonId ?? null,
          requestType: "lab_action_planner",
          promptKey: "lab.action.planner",
          promptVersion,
          promptHash,
          metadata: { labId: lab.id, attempt: attempt + 1 },
        },
      });
      if (result.budgetBlocked) return noteUnused(lab.id, limitReached());

      try {
        const planned = parsePlannedAction(result.content);
        const outputVerdict = await moderateText(planned.userFacingMessage, "output", { audience: "minor", schoolId: input.schoolId });
        if (outputVerdict.verdict !== "SAFE") {
          await enqueueEscalation({
            agentName: "lib.labs.ai.planLabAction",
            userId: input.userId ?? null,
            ...safetyAlert(outputVerdict, "Lab action planner output flagged unsafe for a K-12 audience", `(lab: ${lab.id})`),
            schoolId: input.schoolId ?? null,
          });
          const blocked = outputVerdict.limitReached ? limitReached() : rejected("I can't help with that. If you need support, please talk to your teacher or a trusted adult.", "output_moderation_unsafe");
          return noteUnused(lab.id, blocked);
        }
        return planned;
      } catch (error) {
        if (attempt === 0) {
          continue;
        }
        return noteUnused(lab.id, rejected("I could not turn that request into a safe lab action.", "invalid_planner_json"));
      }
    }

    return rejected("I could not plan that lab action.", "planner_failed");
  } catch (error) {
    const planned = rejected("The lab planner is unavailable right now.", "planner_exception");
    if (!result) await logPlannerCall({
      input,
      labId: labIdForLog,
      promptVersion,
      promptHash,
      rejected: true,
      reason: planned.reason,
      latencyMs: Date.now() - startedAt,
    });
    else noteUnused(labIdForLog, planned);
    return planned;
  }
}

export type { PlanLabActionParams };
