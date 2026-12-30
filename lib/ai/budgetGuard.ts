import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import {
  getAiBudgetDailyCap,
  getAiBudgetMonthlyCap,
  getAiCurriculumDailyBudgetUsd,
  getAiGradingDailyBudgetUsd,
  getAiLabsDailyBudgetUsd,
  getAiTeacherAssistDailyBudgetUsd,
  getAiTutorDailyBudgetUsd,
} from "@/lib/serverFlags";
import { type AiBudgetFeature } from "@/lib/ai/interactionLog";

export type BudgetResult = {
  allowed: boolean;
  remaining: number;
  dailyUsed: number;
  dailyCap: number;
  monthlyUsed: number;
  monthlyCap: number;
  fallbackReason?:
    | "daily_cap_reached"
    | "monthly_cap_reached"
    | "budget_check_unavailable";
};

function getStartOfDay() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function getStartOfMonth() {
  const date = new Date();
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date;
}

function getFeatureDailyCap(feature: AiBudgetFeature) {
  switch (feature) {
    case "tutor":
      return getAiTutorDailyBudgetUsd();
    case "teacherAssist":
      return getAiTeacherAssistDailyBudgetUsd();
    case "grading":
      return getAiGradingDailyBudgetUsd();
    case "curriculum":
      return getAiCurriculumDailyBudgetUsd();
    case "labs":
      return getAiLabsDailyBudgetUsd();
    case "safety":
      return getAiBudgetDailyCap();
    default:
      // A name that is not in the list has no limit to check against, so nothing is spent under it.
      logger.error("[AI_BUDGET] unknown feature; nothing allowed", { feature });
      return 0;
  }
}

/** `client`: the transaction, when the answer must still hold at the moment a booking is written. */
export async function checkBudget(feature: AiBudgetFeature, schoolId?: string | null, client: Pick<typeof prisma, "aiInteractionLog"> = prisma): Promise<BudgetResult> {
  const aiInteractionLogModel = (client as typeof prisma & {
    aiInteractionLog?: { aggregate?: (args: unknown) => Promise<any> };
  }).aiInteractionLog;

  const dailyCap = Math.min(getFeatureDailyCap(feature), getAiBudgetDailyCap());
  const monthlyCap = getAiBudgetMonthlyCap();

  if (!aiInteractionLogModel?.aggregate) {
    logger.error("[AI_BUDGET] budget check unavailable; failing closed", {
      feature,
      schoolId: schoolId ?? null,
    });
    return {
      allowed: false,
      remaining: 0,
      dailyUsed: 0,
      dailyCap,
      monthlyUsed: 0,
      monthlyCap,
      fallbackReason: "budget_check_unavailable",
    };
  }

  try {
    const [dailyResult, monthlyResult] = await Promise.all([
      aiInteractionLogModel.aggregate({
        where: {
          feature,
          timestamp: { gte: getStartOfDay() },
          ...(schoolId ? { schoolId } : {}),
        },
        _sum: { estimatedCostUSD: true },
      }),
      aiInteractionLogModel.aggregate({
        where: { timestamp: { gte: getStartOfMonth() } },
        _sum: { estimatedCostUSD: true },
      }),
    ]);

    const dailyUsed = Number(dailyResult?._sum?.estimatedCostUSD ?? 0);
    const monthlyUsed = Number(monthlyResult?._sum?.estimatedCostUSD ?? 0);

    if (dailyUsed >= dailyCap * 0.8) {
      logger.warn("[AI_BUDGET] feature approaching daily cap", {
        feature,
        used: dailyUsed,
        cap: dailyCap,
        schoolId: schoolId ?? null,
      });
    }

    if (monthlyUsed >= monthlyCap * 0.9) {
      logger.error("[AI_BUDGET] platform approaching monthly cap", {
        used: monthlyUsed,
        cap: monthlyCap,
      });
    }

    const remaining = Math.max(
      0,
      Math.min(dailyCap - dailyUsed, monthlyCap - monthlyUsed)
    );

    if (monthlyUsed >= monthlyCap) {
      return {
        allowed: false,
        remaining,
        dailyUsed,
        dailyCap,
        monthlyUsed,
        monthlyCap,
        fallbackReason: "monthly_cap_reached",
      };
    }

    if (dailyUsed >= dailyCap) {
      return {
        allowed: false,
        remaining,
        dailyUsed,
        dailyCap,
        monthlyUsed,
        monthlyCap,
        fallbackReason: "daily_cap_reached",
      };
    }

    return {
      allowed: true,
      remaining,
      dailyUsed,
      dailyCap,
      monthlyUsed,
      monthlyCap,
    };
  } catch (error) {
    logger.error("[AI_BUDGET] budget check failed; failing closed", {
      feature,
      schoolId: schoolId ?? null,
      error,
    });

    return {
      allowed: false,
      remaining: 0,
      dailyUsed: 0,
      dailyCap,
      monthlyUsed: 0,
      monthlyCap,
      fallbackReason: "budget_check_unavailable",
    };
  }
}
