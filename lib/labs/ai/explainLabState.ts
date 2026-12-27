import { logAIInteraction } from "@/lib/ai/interactionLog";
import { routedCompletion } from "@/lib/ai/routedCompletion";
import { getLabDefinition, isValidLabId } from "@/lib/labs/registry";
import {
  buildLabStateExplainerPrompt,
  buildLabStateExplainerSystemPrompt,
  getLabExplainerPromptMetadata,
} from "@/lib/labs/ai/prompts";
import { moderateText } from "@/lib/agents/moderation";
import { enqueueEscalation } from "@/lib/agents/escalation";
import { safetyAlert } from "@/lib/agents/safetyAlert";

/**
 * NR-9.5: output-only moderation. There is no free-text student input into
 * this function (previousState/nextState are structured lab-runtime values,
 * actionType comes from the validated LabAction union, not raw text), so
 * only the model's generated explanation needs checking before it reaches
 * the student.
 */

type ExplainLabStateParams = {
  labId: string;
  previousState: unknown;
  nextState: unknown;
  actionType?: string | null;
  userId?: string | null;
  studentId?: string | null;
  schoolId?: string | null;
  lessonId?: string | null;
  route?: string;
};

const FALLBACK_EXPLANATION =
  "The lab state changed. Compare the before and after values to connect the action with the result.";

function under120Words(value: string): string {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  return words.slice(0, 120).join(" ");
}

/** For a request that ended without a call. routedCompletion records each call itself. */
async function logExplainerCall(params: {
  input: ExplainLabStateParams;
  labId: string;
  promptVersion?: string | null;
  promptHash?: string | null;
  fallbackUsed: boolean;
  latencyMs: number;
}) {
  await logAIInteraction({
    route: params.input.route ?? "/api/labs/[labId]/explain",
    feature: "labs",
    schoolId: params.input.schoolId ?? null,
    userId: params.input.userId ?? null,
    studentId: params.input.studentId ?? params.input.userId ?? null,
    lessonId: params.input.lessonId ?? null,
    requestType: "lab_state_explainer",
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUSD: 0,
    model: null,
    tier: "smart",
    promptKey: "lab.state.explainer",
    promptVersion: params.promptVersion ?? null,
    promptHash: params.promptHash ?? null,
    fallbackUsed: params.fallbackUsed,
    latencyMs: params.latencyMs,
    metadata: {
      labId: params.labId,
      actionType: params.input.actionType ?? null,
    },
  });
}

export async function explainLabState(input: ExplainLabStateParams): Promise<string> {
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof routedCompletion>> | null = null;
  let promptVersion: string | null = null;
  let promptHash: string | null = null;

  try {
    if (!isValidLabId(input.labId)) {
      await logExplainerCall({
        input,
        labId: input.labId,
        fallbackUsed: true,
        latencyMs: Date.now() - startedAt,
      });
      return FALLBACK_EXPLANATION;
    }

    const lab = getLabDefinition(input.labId);
    const metadata = getLabExplainerPromptMetadata();
    promptVersion = metadata.version;
    promptHash = metadata.hash;
    const userPrompt = buildLabStateExplainerPrompt({
      lab,
      previousState: input.previousState,
      nextState: input.nextState,
      actionType: input.actionType ?? "UNKNOWN",
    });

    result = await routedCompletion({
      forceSmartTier: true,
      maxTokens: 180,
      messages: [
        {
          role: "system",
          content: buildLabStateExplainerSystemPrompt(),
        },
        { role: "user", content: userPrompt },
      ],
      aiUsage: {
        route: input.route ?? "/api/labs/[labId]/explain",
        feature: "labs",
        schoolId: input.schoolId ?? null,
        userId: input.userId ?? null,
        studentId: input.studentId ?? input.userId ?? null,
        lessonId: input.lessonId ?? null,
        requestType: "lab_state_explainer",
        promptKey: "lab.state.explainer",
        promptVersion,
        promptHash,
        metadata: { labId: lab.id, actionType: input.actionType ?? null },
      },
    });
    // The reply of a stopped call is a note for the program, never words for a pupil.
    if (result.budgetBlocked) return FALLBACK_EXPLANATION;

    const explanation = (!result.stopIssue && under120Words(result.content)) || FALLBACK_EXPLANATION;
    const outputVerdict = await moderateText(explanation, "output", { audience: "minor", schoolId: input.schoolId });
    if (outputVerdict.verdict !== "SAFE") {
      await enqueueEscalation({
        agentName: "lib.labs.ai.explainLabState",
        userId: input.userId ?? null,
        ...safetyAlert(outputVerdict, "Lab state explainer output flagged unsafe for a K-12 audience", `(lab: ${lab.id})`),
        schoolId: input.schoolId ?? null,
      });
      return FALLBACK_EXPLANATION;
    }

    return explanation;
  } catch {
    if (!result) await logExplainerCall({
      input,
      labId: input.labId,
      promptVersion,
      promptHash,
      fallbackUsed: true,
      latencyMs: Date.now() - startedAt,
    });
    return FALLBACK_EXPLANATION;
  }
}

export type { ExplainLabStateParams };
