/** An order of several paid parts is booked whole before the first part is asked, so neither its own parts nor another order can go past the limit. */
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: new Map<string, number>(), spent: 0, cap: 1, queue: Promise.resolve() as Promise<unknown>, log: vi.fn(), locks: 0, down: false }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: h.log }));
vi.mock("@/lib/serverFlags", () => ({ getAiBudgetDailyCap: () => h.cap, getAiBudgetMonthlyCap: () => 100, getAiCurriculumDailyBudgetUsd: () => h.cap }));
vi.mock("@/lib/db", () => {
  const table = {
    aggregate: async () => ({ _sum: { estimatedCostUSD: h.spent + [...h.rows.values()].reduce((a, b) => a + b, 0) } }),
    create: async ({ data }: { data: { estimatedCostUSD: number } }) => { const id = `r-${h.rows.size + 1}`; h.rows.set(id, data.estimatedCostUSD); return { id }; },
    update: async ({ where, data }: { where: { id: string }; data: { estimatedCostUSD: number } }) => { if (h.down) throw new Error("database down"); h.rows.set(where.id, data.estimatedCostUSD); },
    deleteMany: async ({ where }: { where: { id: string } }) => { if (h.down) throw new Error("database down"); h.rows.delete(where.id); },
  };
  // One transaction at a time, as the lock does it; only the transaction's own client may be used inside.
  const tx = { aiInteractionLog: table, $executeRaw: async () => { h.locks++; } };
  return { prisma: { aiInteractionLog: { ...table, aggregate: async () => { throw new Error("outside the transaction"); } }, $transaction: (work: (t: typeof tx) => Promise<unknown>) => (h.queue = h.queue.catch(() => {}).then(() => work(tx))) } };
});
vi.mock("@/lib/supabaseStorage", () => ({ uploadBinaryToSupabase: async () => "https://x/a.mp3" }));
import { reserveAiLimit } from "@/lib/ai/directSpend";
import { generateElevenLabsLessonAudio } from "@/lib/lessons/elevenLabsLessonAudio";
import { chunkTextForTTS } from "@/lib/audio/chunkText";
import { estimateElevenLabsCostUsd } from "@/lib/elevenlabs";

const held = () => [...h.rows.values()].reduce((a, b) => a + b, 0);
const part = (costUsd: number) => ({ route: "r", requestType: "tts_section", provider: "elevenlabs", model: "m", costUsd });
beforeEach(() => { h.rows.clear(); h.spent = 0; h.cap = 1; h.down = false; h.locks = 0; h.log.mockReset().mockImplementation(async (row: { estimatedCostUSD: number }) => { h.spent += row.estimatedCostUSD; return {}; }); vi.stubEnv("ELEVENLABS_API_KEY", "synthetic"); });

it("an order that is larger than what is left is refused before anything is asked", async () => {
  h.spent = 0.8; for (const total of [0.3, NaN, -0.1, -Infinity, Infinity]) await expect(reserveAiLimit({}, total)).rejects.toMatchObject({ code: "ai_limit_reached" }); expect(h.rows.size).toBe(0);
});
it("two orders at the same time cannot both have the same remainder", async () => {
  const both = await Promise.allSettled([reserveAiLimit({}, 0.6), reserveAiLimit({}, 0.6)]);
  expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]); expect(held()).toBeCloseTo(0.6); expect(h.locks).toBe(2);
});
it("each paid part moves from the booking to the real costs, and the rest is given back at the end", async () => {
  const order = await reserveAiLimit({}, 0.6); await order.record(part(0.2)); expect([h.spent, held()]).toEqual([0.2, expect.closeTo(0.4)]);
  await order.release(); expect([h.spent, held()]).toEqual([0.2, 0]);
});
it("a paid part that could not be saved stays booked", async () => {
  const order = await reserveAiLimit({}, 0.6); h.log.mockResolvedValueOnce(null); await order.record(part(0.2)); await order.release(); expect(held()).toBeCloseTo(0.2);
  const next = await reserveAiLimit({}, 0.5); h.log.mockRejectedValueOnce(new Error("down")); await next.record(part(0.3)); await next.release(); expect(held()).toBeCloseTo(0.5);
});
it("a booking that cannot be changed stays whole, and the paid work is kept", async () => {
  const order = await reserveAiLimit({}, 0.6); h.down = true; await order.record(part(0.2)); await order.release(); expect(held()).toBeCloseTo(0.6);
});
it("the teacher's narration asks the vendor for no part when the limit has room for the first part only", async () => {
  const text = Array.from({ length: 200 }, (_, i) => `The market in town number ${i} was busy that morning.`).join(" "), costs = chunkTextForTTS(text).map((chunk) => estimateElevenLabsCostUsd(chunk)); expect(costs.length).toBeGreaterThan(1);
  const web = vi.fn(async () => new Response("mp3")); vi.stubGlobal("fetch", web); const make = () => generateElevenLabsLessonAudio({ lessonId: "l", contentVersion: "1", grade: 5, subject: "ENGLISH", text });
  h.cap = costs[0]; await expect(make()).rejects.toMatchObject({ code: "ai_limit_reached" }); expect(web).not.toHaveBeenCalled();
  h.cap = 1; await make(); expect(web).toHaveBeenCalledTimes(costs.length); expect(h.spent).toBeCloseTo(costs.reduce((a, b) => a + b, 0)); expect(held()).toBe(0);
});
