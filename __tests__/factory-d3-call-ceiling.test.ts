/**
 * Owner D3 (12-14), engineering evidence for Atlas, $0: the second AR1 canary may reserve 39 calls, scoped to the exact
 * frozen order bytes through hash-verified blueprint provenance; no global change. Proves the 39th dispatch is allowed,
 * the 40th is refused BEFORE dispatch, dollar and token stops refuse before dispatch, and a failed dispatch keeps its
 * reservation (settlement unknown). Not a paid authorization.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES, blueprintHash, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { createModelExecutors, runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { assertCallsWithinCeiling, callCeiling, GENERAL_CALL_CEILING, HARD_CALL_CEILING, loadOrderRules, parseOrderRules, rulesPathFor, rulesSha256 } from "@/lib/content-factory/v2/orderRules";
import { parseLiveArguments } from "@/scripts/content-factory-v4/liveRunCli";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const RULES = rulesPathFor(ORDER);
const AR1_ORDER_ID = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1";
const ar1 = () => buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const reseal = (b: UnitBlueprint, provenance: UnitBlueprint["provenance"]) => {
  const { contentHash: _, ...rest } = { ...b, provenance };
  return { ...rest, contentHash: blueprintHash(rest) } as UnitBlueprint;
};
/** An order stored where no rules file exists (a genuinely different order with no order rules). */
const ruleless = () => reseal(ar1(), ar1().provenance.map((p) => (p.id === AR1_ORDER_ID ? { ...p, id: "GO-G04-OTHER", sourceRef: "curriculum/factory-orders/other/order.json", sha256: "e".repeat(64) } : p)));
/** Same order path, different order bytes: the rules file next to it is bound to other bytes. */
function otherOrder(): UnitBlueprint {
  const b = ar1();
  const provenance = b.provenance.map((p) => (p.id === AR1_ORDER_ID ? { ...p, sha256: "d".repeat(64) } : p));
  const { contentHash: _, ...rest } = { ...b, provenance };
  return { ...rest, contentHash: blueprintHash(rest) } as UnitBlueprint;
}
const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
type Budget = { usd: number; tokens: number; calls: number; maxOutputTokens: number };
const BUDGET: Budget = { usd: 25, tokens: 6_000_000, calls: 39, maxOutputTokens: 8000 };

function executors(blueprint: UnitBlueprint, budget: Budget, fail = new Set<number>()) {
  let dispatched = 0;
  const complete = (async () => {
    dispatched++;
    if (fail.has(dispatched)) throw new Error("socket hang up");
    return { content: "{}", model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0.0001, latencyMs: 1 };
  }) as never;
  const ex = createModelExecutors({ blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z", complete, budget });
  return { ex, dispatched: () => dispatched };
}
const call = (ex: ReturnType<typeof executors>["ex"]) => ex.complete({ provider: "openai", responseFormat: "json", forceSmartTier: true,
  messages: [{ role: "user", content: "D3 engineering probe" }],
  aiUsage: { route: "factory-model-proof", feature: "curriculum", promptKey: "factory.v2.assessment_designer", promptVersion: "1.1.0", promptHash: "0".repeat(64) } } as never);

const RAW = () => JSON.parse(readFileSync(RULES, "utf8")) as Record<string, any>;
const withRules = (edit: (r: Record<string, any>) => void) => { const r = RAW(); edit(r); return JSON.stringify(r); };

describe("Owner rule 5: order rules file (CoS conditions 1-6)", () => {
  it("AR1 loads its bound rules; the receipt sha256 is over LF bytes (the committed blob)", () => {
    const loaded = loadOrderRules(ar1())!;
    expect(loaded.path).toBe(RULES);
    expect(loaded.sha256).toBe(rulesSha256(readFileSync(RULES, "utf8")));
    expect(loaded.rules.callCeiling).toEqual({ calls: 39, authority: "owner-D3-2026-12-14", scope: "SECOND_AR1_CANARY_ONLY", usdCapUnchanged: 25, paidRunAuthorization: false });
    expect(loaded.rules.completeness!.author).toBe("T2");
    expect(rulesSha256("a\r\nb")).toBe(rulesSha256("a\nb"));
  });
  it("a rules file can never raise the ceiling: 40 and 1000 are refused (hard core maximum 39)", () => {
    expect(HARD_CALL_CEILING).toBe(39);
    for (const calls of [40, 1000]) expect(() => parseOrderRules(withRules((r) => { r.callCeiling.calls = calls; }), ar1(), RULES)).toThrow(/^factory_order_rules_invalid:too_big@callCeiling.calls/);
    expect(() => parseOrderRules(withRules((r) => { r.callCeiling.calls = 29; }), ar1(), RULES)).toThrow(/too_small@callCeiling.calls/);
  });
  it("fails closed: malformed, extra key, missing authority fields, paid authorization, mismatched order", () => {
    expect(() => parseOrderRules("{", ar1(), RULES)).toThrow("factory_order_rules_invalid:not_json");
    expect(() => parseOrderRules(withRules((r) => { r.extra = 1; }), ar1(), RULES)).toThrow(/unrecognized_keys/);
    expect(() => parseOrderRules(withRules((r) => { delete r.callCeiling.authority; }), ar1(), RULES)).toThrow(/factory_order_rules_invalid/);
    expect(() => parseOrderRules(withRules((r) => { r.callCeiling.paidRunAuthorization = true; }), ar1(), RULES)).toThrow(/factory_order_rules_invalid/);
    expect(() => parseOrderRules(withRules((r) => { r.callCeiling.usdCapUnchanged = 50; }), ar1(), RULES)).toThrow(/factory_order_rules_invalid/);
    expect(() => parseOrderRules(withRules((r) => { r.orderSha256 = "f".repeat(64); }), ar1(), RULES)).toThrow("factory_order_rules_mismatch");
    expect(() => loadOrderRules(otherOrder())).toThrow("factory_order_rules_mismatch"); // order bytes changed, rules stale
    expect(() => executors(otherOrder(), { ...BUDGET, calls: 30 })).toThrow("factory_order_rules_mismatch");
  });
  it("a non-matching order with no rules file gets no rules and the general ceiling of 30", () => {
    expect(loadOrderRules(ruleless())).toBeNull();
    expect(callCeiling(ruleless(), null)).toBe(GENERAL_CALL_CEILING);
  });
  it("phase roles replace hard-coded ids: CoS's guide check gets its phase ids from the rules", () => {
    const loaded = loadOrderRules(ar1());
    expect(loaded!.rules.teacherGuide!.phaseRoles["explicit-teaching"]).toBe("EXPLICIT_MODEL");
  });
});

describe("CLI max-calls derive from the loaded order's ceiling (CoS a-d)", () => {
  const live = (extra: string[]) => parseLiveArguments(["--live", "--order", AR1_ORDER_ID, "--allocation", "a1", "--budget-usd", "5", "--env-file", "x.env", "--out", "o", ...extra]);
  it("(a) AR1 with 39 is accepted", () => {
    expect(live(["--max-calls", "39"]).maxCalls).toBe(39);
    expect(() => assertCallsWithinCeiling(39, ar1(), loadOrderRules(ar1()))).not.toThrow();
  });
  it("(b) AR1 with 40 is refused", () => {
    expect(() => live(["--max-calls", "40"])).toThrow();
    expect(() => assertCallsWithinCeiling(40, ar1(), loadOrderRules(ar1()))).toThrow("factory_max_calls_over_order_ceiling");
  });
  it("(c) any other order with 31 is refused", () => {
    expect(() => assertCallsWithinCeiling(31, ruleless(), loadOrderRules(ruleless()))).toThrow("factory_max_calls_over_order_ceiling");
    expect(() => assertCallsWithinCeiling(30, ruleless(), null)).not.toThrow();
  });
  it("(d) no flag gives 30", () => {
    expect(live([]).maxCalls).toBe(30);
  });
});

describe("D3 order-scoped call ceiling", () => {
  it("39 applies to the exact frozen AR1 order only; an order without rules keeps the general 30", () => {
    expect(callCeiling(ar1(), loadOrderRules(ar1()))).toBe(39);
    expect(callCeiling(ar1(), null)).toBe(GENERAL_CALL_CEILING);
    expect(GENERAL_CALL_CEILING).toBe(30);
  });
  it("a budget above the scoped ceiling is refused at construction, before any dispatch", () => {
    expect(() => executors(ruleless(), { ...BUDGET, calls: 31 })).toThrow("factory_budget_calls_over_ceiling");
    expect(() => executors(ruleless(), { ...BUDGET, calls: 30 })).not.toThrow();
    expect(() => executors(ar1(), { ...BUDGET, calls: 40 })).toThrow(); // schema maximum
  });
  it("forged provenance cannot claim the ceiling: the blueprint hash check fails first", () => {
    const b = ar1();
    const forged = { ...otherOrder(), contentHash: b.contentHash }; // claims AR1's hash with altered provenance
    expect(() => executors(forged, BUDGET)).toThrow("blueprint_hash_mismatch");
  });
  it("AR1 at 39: the 39th dispatch is allowed and the 40th is refused before dispatch", async () => {
    const { ex, dispatched } = executors(ar1(), BUDGET);
    for (let i = 1; i <= 39; i++) await call(ex);
    expect(dispatched()).toBe(39);
    await expect(call(ex)).rejects.toThrow("factory_budget_exhausted");
    expect(dispatched()).toBe(39);
    expect(ex.receipts).toHaveLength(39);
  });
  it("another order at 30: the 31st is refused before dispatch", async () => {
    const { ex, dispatched } = executors(ruleless(), { ...BUDGET, calls: 30 });
    for (let i = 1; i <= 30; i++) await call(ex);
    await expect(call(ex)).rejects.toThrow("factory_budget_exhausted");
    expect(dispatched()).toBe(30);
  });
  it("dollar and token stops refuse before dispatch, whatever calls remain", async () => {
    const usd = executors(ar1(), { ...BUDGET, usd: 0.0001 });
    await expect(call(usd.ex)).rejects.toThrow("factory_budget_exhausted");
    expect(usd.dispatched()).toBe(0);
    const tokens = executors(ar1(), { ...BUDGET, tokens: 1000 });
    await expect(call(tokens.ex)).rejects.toThrow("factory_budget_exhausted");
    expect(tokens.dispatched()).toBe(0);
  });
  it("a failed dispatch keeps its reservation (settlement unknown) and counts against the 39", async () => {
    const { ex, dispatched } = executors(ar1(), BUDGET, new Set([5]));
    for (let i = 1; i <= 39; i++) { if (i === 5) await expect(call(ex)).rejects.toThrow("factory_provider_call_failed"); else await call(ex); }
    const failed = ex.receipts.filter((r) => r.status === "FAILED_UNKNOWN_USAGE");
    expect(failed).toHaveLength(1);
    expect(failed[0].reservedCostUSD).toBeGreaterThan(0);
    expect(failed[0].estimatedCostUSD).toBeNull();
    await expect(call(ex)).rejects.toThrow("factory_budget_exhausted");
    expect(dispatched()).toBe(39);
  });
});

describe("D3 run-level accounting on the real factory path ($0)", () => {
  async function run(failFirstAttempt: boolean) {
    const blueprint = ar1();
    const fixture = mockProviders(blueprint, { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(), teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock).` });
    const keys: string[] = [];
    const complete = (async (req: { aiUsage?: { promptKey?: string }; messages: { content: unknown }[] }) => {
      const body = req.messages.map((m) => String(m.content)).join("\n");
      keys.push(req.aiUsage?.promptKey ?? "");
      const unit = /CONTRACT \S+ for (resource|section) (\S+)/.exec(body);
      if (failFirstAttempt && unit && (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt === 1)
        return { content: "not json", model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0, latencyMs: 1 };
      return (fixture as (r: unknown) => Promise<unknown>)(req);
    }) as never;
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z", complete, budget: BUDGET });
    return { proof, keys };
  }
  const tally = (keys: string[]) => keys.reduce<Record<string, number>>((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});
  it("no failure: 23 calls (16 author units, 2 blind solves, 2 rubric reviews, 3 panel)", async () => {
    const { proof, keys } = await run(false);
    const t = tally(keys);
    expect(keys).toHaveLength(23);
    expect(t["factory.v2.teacher_guide_section"]).toBe(6);
    expect(t["factory.v2.answer-key-solver"]).toBe(2);
    expect(t["factory.v2.rubric-reviewer"]).toBe(2);
    expect(proof.receipts).toHaveLength(23);
  });
  it("every non-lesson unit fails its first attempt: total stays within 39 and every dispatch has a receipt", async () => {
    const { proof, keys } = await run(true);
    expect(keys.length).toBeLessThanOrEqual(39);
    expect(proof.receipts).toHaveLength(keys.length);
    expect(proof.receipts.filter((r) => r.status === "COMPLETED")).toHaveLength(keys.length);
    console.log(`D3_WORST_CASE_OBSERVED calls=${keys.length} status=${proof.result.status} by_key=${JSON.stringify(tally(keys))}`);
  });
});
