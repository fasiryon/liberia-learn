/** The booking of a paid order on a real PostgreSQL. Only for a throwaway database: LL_AI_BOOKING_DB_TEST=1 and a database named ai_booking_t1_*. */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL ?? "";
const open = process.env.LL_AI_BOOKING_DB_TEST === "1" && /@127\.0\.0\.1:\d+\/ai_booking_t1_\d+(\?|$)/.test(url);

describe.runIf(open)("booking a paid order on a real database", async () => {
  if (!open) return;
  process.env.AI_BUDGET_DAILY_CAP_USD = "1"; process.env.AI_BUDGET_MONTHLY_CAP_USD = "100"; process.env.AI_CURRICULUM_DAILY_BUDGET_USD = "1";
  const { prisma } = await import("@/lib/db"); const { reserveAiLimit } = await import("@/lib/ai/directSpend"); const { checkBudget } = await import("@/lib/ai/budgetGuard");
  const used = async () => (await checkBudget("curriculum")).dailyUsed;
  const part = (costUsd: number) => ({ route: "r", requestType: "tts_section", provider: "openai", model: "tts-1", costUsd });
  beforeEach(async () => { await prisma.aiInteractionLog.deleteMany(); });
  afterAll(() => prisma.$disconnect());

  it("has the limits this test counts with", async () => expect((await checkBudget("curriculum")).remaining).toBe(1));
  it("eight orders at once: only those that fit together are booked", async () => {
    const all = await Promise.allSettled(Array.from({ length: 8 }, () => reserveAiLimit({}, 0.3)));
    expect(all.filter((one) => one.status === "fulfilled")).toHaveLength(3); expect(await used()).toBeCloseTo(0.9);
    for (const one of all) if (one.status === "rejected") expect(one.reason).toMatchObject({ code: "ai_limit_reached" });
  });
  it("a paid part moves to the real costs and the rest is given back", async () => {
    const order = await reserveAiLimit({}, 0.6); await order.record(part(0.2)); expect(await used()).toBeCloseTo(0.6);
    await order.release(); expect(await used()).toBeCloseTo(0.2); expect(await prisma.aiInteractionLog.count({ where: { requestType: "spend_booking" } })).toBe(0);
  });
  it("a part that may have been charged stays booked", async () => { const order = await reserveAiLimit({}, 0.6); order.keep(0.25); await order.release(); expect(await used()).toBeCloseTo(0.25); });
});
