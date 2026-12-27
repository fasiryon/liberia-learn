import { randomUUID } from "node:crypto";
import { checkBudget } from "@/lib/ai/budgetGuard";
import { logAIInteraction, type LogAIInteractionInput } from "@/lib/ai/interactionLog";
import { logger } from "@/lib/logger";

/** For paid calls that do not go through routedCompletion: Canva, the search index, pictures and narration. */
export type SpendContext = { feature?: LogAIInteractionInput["feature"]; schoolId?: string | null; userId?: string | null };

/** Nothing was asked and nothing was paid. Asking again at once gives the same result. */
export class AiLimitError extends Error {
  readonly status = 429;
  readonly code = "ai_limit_reached";
  constructor() { super("The AI limit was reached. Please try again later."); }
}
export const isAiLimitError = (error: unknown): boolean => (error as { code?: string } | null)?.code === "ai_limit_reached";

/** Call it before the provider is asked. */
export async function requireAiLimit(context: SpendContext = {}): Promise<void> {
  if (!(await checkBudget(context.feature ?? "curriculum", context.schoolId)).allowed) throw new AiLimitError();
}

/** Call it as soon as the reply is in, before the reply is judged: an unusable reply was paid for too. */
export async function recordDirectCall(call: SpendContext & Pick<LogAIInteractionInput, "route" | "requestType" | "provider" | "model" | "inputTokens" | "outputTokens" | "contentId" | "lessonId" | "contentVersion" | "metadata"> & { costUsd: number }): Promise<void> {
  const { costUsd, feature = "curriculum", ...rest } = call;
  try {
    await logAIInteraction({ ...rest, feature, estimatedCostUSD: costUsd, callKey: randomUUID() });
  } catch (error) {
    // The work is paid for, so it is kept. The missing record must be seen.
    logger.error("[AI_BUDGET] paid call not recorded", { requestType: call.requestType, model: call.model, costUsd, error });
  }
}
