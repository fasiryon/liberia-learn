import { randomUUID } from "node:crypto";
import { checkBudget } from "@/lib/ai/budgetGuard";
import { logAIInteraction, type LogAIInteractionInput } from "@/lib/ai/interactionLog";
import { prisma } from "@/lib/db";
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

type PaidCall = SpendContext & Pick<LogAIInteractionInput, "route" | "requestType" | "provider" | "model" | "inputTokens" | "outputTokens" | "contentId" | "lessonId" | "contentVersion" | "metadata"> & { costUsd: number };

/** Call it as soon as the reply is in, before the reply is judged: an unusable reply was paid for too. False: it could not be saved. */
export async function recordDirectCall(call: PaidCall): Promise<boolean> {
  const { costUsd, feature = "curriculum", ...rest } = call;
  try {
    if ((await logAIInteraction({ ...rest, feature, estimatedCostUSD: costUsd, callKey: randomUUID() })) !== null) return true;
    logger.error("[AI_BUDGET] paid call not recorded", { requestType: call.requestType, model: call.model, costUsd });
  } catch (error) {
    // The work is paid for, so it is kept. The missing record must be seen.
    logger.error("[AI_BUDGET] paid call not recorded", { requestType: call.requestType, model: call.model, costUsd, error });
  }
  return false;
}

export type SpendBooking = { record: (call: PaidCall) => Promise<void>; keep: (costUsd: number) => void; release: () => Promise<void> };

/**
 * For an order of several paid parts. The whole estimate is booked before the first part is asked, one order at a time, so the
 * parts of one order, or two orders together, cannot go past the limit. The booking is a row that counts towards the limits.
 * `record` moves a part from the booking to the real costs. `release`, always at the end, gives back what was not used.
 * `keep` is for a part that may have been charged. That, and what could not be saved, stays booked,
 * and so does the rest of a run that a server stops.
 */
export async function reserveAiLimit(context: SpendContext, totalUsd: number): Promise<SpendBooking> {
  const feature = context.feature ?? "curriculum";
  const { id } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('ai-spend-booking', 0))`;
    const budget = await checkBudget(feature, context.schoolId, tx);
    // A hair of tolerance, because sums of small prices are not exact. A price that is no number, or below nothing, books nothing.
    if (!budget.allowed || !(totalUsd >= 0 && budget.remaining + 1e-9 >= totalUsd)) throw new AiLimitError();
    return tx.aiInteractionLog.create({ data: { schoolId: context.schoolId ?? null, userId: context.userId ?? null, feature, subject: "general", strandKey: "general", requestType: "spend_booking", estimatedCostUSD: totalUsd }, select: { id: true } });
  });
  let booked = totalUsd, unsaved = 0;
  const failed = (error: unknown) => logger.error("[AI_BUDGET] booking not updated; it keeps counting", { id, error });
  return {
    async record(call) {
      if (!(await recordDirectCall({ ...context, ...call }))) { unsaved += call.costUsd; return; }
      booked = Math.max(unsaved, booked - call.costUsd);
      await prisma.aiInteractionLog.update({ where: { id }, data: { estimatedCostUSD: booked } }).catch(failed);
    },
    keep(costUsd) { unsaved += costUsd; },
    async release() {
      await (unsaved > 0 ? prisma.aiInteractionLog.update({ where: { id }, data: { estimatedCostUSD: unsaved } }) : prisma.aiInteractionLog.deleteMany({ where: { id } })).catch(failed);
    },
  };
}
