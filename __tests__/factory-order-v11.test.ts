/**
 * Governed factory order schema 1.1.0 (CoS 12-07; answers the owner's ChatGPT REVISE of the obj4 order). Additive and
 * ENFORCED: every 1.1.0 field is refused on a 1.0.0 order and has a rule. Fixture = CoS AR1 order (f630d357) with only
 * schemaVersion bumped to 1.1.0. Orders carry no keys or answers.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder, governedOrderSchema } from "@/lib/content-factory/v2/governedOrder";
import { blockingPlanProblems, isPlanLiveEligible, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";

const FIX = "__tests__/fixtures/factory-orders/obj4-ar1-v11.fixture.json";
const RET3 = "curriculum/factory-orders/g4-fractions-obj4/order-ret3.json";
const load = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const build = (order: unknown) => buildGovernedOrder({ orderPath: "curriculum/factory-orders/g4-fractions-obj4/x.json", repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(order) });
const mutate = (f: (o: any) => void) => { const o = load(FIX); f(o); return o; };
const ev = (o: any, id: string) => o.evidence.find((e: any) => e.id === id);

describe("order 1.1.0", () => {
  it("the AR1 order builds, carries every 1.1.0 fact into the sealed blueprint, and is stays NOT live-eligible with S1-S6 registered (CoS registration candidate)", () => {
    const { blueprint, orderPin } = build(load(FIX));
    expect(orderPin.version).toBe("1.1.0");
    const v11 = blueprint.packageRequirements!.orderV11!;
    expect(Object.keys(v11.deliveryWindows).sort()).toEqual(["CORE_45", "DELAYED_7D", "ENRICHMENT_OPTIONAL", "FOLLOW_UP_15", "HOMEWORK"]);
    expect(v11.unmeasuredEvidence).toEqual(["g4-frac-obj4-lesson-guided"]);
    expect(v11.evidenceWindows["g4-frac-obj4-lesson-guided"]).toBeNull();
    expect(v11.evidenceWindows["g4-frac-obj4-quiz-explain"]).toBe("FOLLOW_UP_15");
    expect(Object.values(v11.markingAuthority).every((m) => m.teacherMarkAuthoritative === false && m.authority === "ASSESSMENT_V2")).toBe(true);
    expect(Object.fromEntries(v11.safetyControls.map((c) => [c.id, c.enforcement]))).toEqual({ "S1-ANSWER-FREE-LEARNER": "ENFORCED", "S2-PROTECTED-RESOURCES": "ENFORCED",
      "S3-FORM-B": "ENFORCED", "S4-AGE": "ENFORCED", "S5-MATH": "ENFORCED", "S6-DRAFT-ONLY": "ENFORCED" });
    expect(v11.watchFor.map((w) => w.id)).toEqual(["g4-fractions-unequal-groups", "g4-fractions-count-as-fraction"]);
    expect(blueprint.misconceptions.map((m) => m.id)).toEqual(["g4-fractions-numerator-denominator-reversal"]);
    const plan = validatePackagePlan(blueprint), blocks = blockingPlanProblems(plan);
    // Registration candidate (CoS 12-13): no SAFETY entry is pending, yet the plan stays NOT live-eligible on the
    // remaining non-safety deliveries (D-RET next-school-day tasks, pending Atlas/academic review).
    expect(plan.deliveryPending.filter((d) => d.startsWith("SAFETY:"))).toEqual([]);
    expect(plan.deliveryPending.length).toBeGreaterThan(0);
    expect(isPlanLiveEligible(plan)).toBe(false);
    expect(blocks.some((b) => b.startsWith("safety"))).toBe(false); // keyless validity is not blocked by a live-only gate
  });
  it("a 1.0.0 order using any 1.1.0 field is refused; the registered RET3 (1.0.0) still builds unchanged", () => {
    expect(() => build(mutate((o) => { o.schemaVersion = "liberialearn-governed-factory-order/1.0.0"; }))).toThrow(/v11_field_requires_schema_1_1_0:requirements\.deliveryWindows/);
    const { orderPin, blueprint } = build(load(RET3));
    expect(orderPin.version).toBe("1.0.0");
    expect(blueprint.packageRequirements!.orderV11).toBeUndefined();
  });
  it("teacher marks can never be declared authoritative; marking must be Assessment V2", () => {
    expect(governedOrderSchema.safeParse(mutate((o) => { o.requirements.assessments[0].markingAuthority.teacherMarkAuthoritative = true; })).success).toBe(false);
    expect(governedOrderSchema.safeParse(mutate((o) => { o.requirements.assessments[0].markingAuthority.authority = "TEACHER"; })).success).toBe(false);
  });
  it("watch-for entries can never be governed", () => {
    expect(governedOrderSchema.safeParse(mutate((o) => { o.support.watchFor[0].governed = true; })).success).toBe(false);
  });

  const refusals: [string, (o: any) => void, RegExp][] = [
    ["measured evidence without a window", (o) => { delete ev(o, "g4-frac-obj4-cw-find").deliveryWindow; }, /evidence_window_missing:g4-frac-obj4-cw-find/],
    ["a window that omits one of its tasks", (o) => { o.requirements.deliveryWindows.CORE_45.evidence = o.requirements.deliveryWindows.CORE_45.evidence.filter((x: string) => x !== "g4-frac-obj4-cw-find"); }, /window_omits_evidence:CORE_45:g4-frac-obj4-cw-find/],
    ["a window listing another window's task", (o) => { o.requirements.deliveryWindows.HOMEWORK.evidence.push("g4-frac-obj4-cw-find"); }, /window_lists_foreign_evidence:HOMEWORK:g4-frac-obj4-cw-find/],
    ["an unknown window", (o) => { ev(o, "g4-frac-obj4-cw-find").deliveryWindow = "LUNCH"; }, /evidence_window_unknown:g4-frac-obj4-cw-find:LUNCH/],
    ["enrichment that is not optional", (o) => { delete ev(o, "g4-frac-obj4-extension-optional").optional; }, /enrichment_must_be_optional_extension:g4-frac-obj4-extension-optional/],
    ["unmeasured evidence that carries items", (o) => { ev(o, "g4-frac-obj4-lesson-guided").items = 2; }, /unmeasured_evidence_must_be_unscored_and_item_free/],
    ["unmeasured evidence given a window", (o) => { ev(o, "g4-frac-obj4-lesson-guided").deliveryWindow = "CORE_45"; }, /unmeasured_evidence_has_window/],
    ["a rubric assessment without marking authority", (o) => { delete o.requirements.assessments[0].markingAuthority; }, /marking_authority_missing/],
    ["marking not bound to the attempt", (o) => { o.requirements.assessments[0].markingAuthority.bindTo = ["learnerId"]; }, /marking_binding_missing:.*:attemptId/],
    ["a KEYED policy on a rubric assessment", (o) => { o.requirements.assessments[0].markingAuthority.scoringPolicy = "KEYED: keys only"; }, /scoring_policy_contradicts_flags:.*:KEYED/],
    ["an ANALYTIC_RUBRIC policy without the rubric version bound", (o) => { const m = o.requirements.assessments[0].markingAuthority; m.scoringPolicy = "ANALYTIC_RUBRIC: rubric";
      m.bindTo = m.bindTo.filter((k: string) => k !== "rubricVersion"); }, /marking_binding_missing:.*:rubricVersion/],
    ["a watch-for entry reusing the governed signal", (o) => { o.support.watchFor[0].id = "g4-fractions-numerator-denominator-reversal"; }, /watch_for_is_governed/],
    ["a watch-for on an unknown task", (o) => { o.support.watchFor[0].whereToWatch = ["nope"]; }, /watch_for_evidence_unknown/],
    ["a probe on an unknown task", (o) => { Object.values<any>(o.misconceptions)[0].detectionProbes[0].evidenceId = "nope"; }, /probe_evidence_unknown/],
    ["probes below the distinct minimum", (o) => { const m = Object.values<any>(o.misconceptions)[0]; m.detectionProbes = [m.detectionProbes[0]]; }, /probes_below_minimum/],
    ["a required produced probe that is missing", (o) => { const m = Object.values<any>(o.misconceptions)[0]; m.detectionProbes = m.detectionProbes.map((p: any) => ({ ...p, responseType: p.responseType === "PRODUCED" ? "SELECTED" : p.responseType })); }, /produced_probe_missing/],
    ["a sequence window that disagrees with its tasks", (o) => { o.sequence.find((s: any) => s.resourceId === "g4-frac-obj4-transfer").window = "HOMEWORK"; }, /sequence_window_disagrees/],
    ["duplicated safety ids", (o) => { o.requirements.safety[1].id = o.requirements.safety[0].id; }, /safety_id_duplicated/],
  ];
  it.each(refusals)("refuses %s", (_label, change, code) => {
    expect(() => build(mutate(change))).toThrow(code);
  });
});

describe("registered AR1 order (CoS 12-07)", () => {
  it("pins the academic approval to v11 and the historical Atlas verdict to its reviewed source", async () => {
    const { createHash } = await import("node:crypto");
    const { resolveReviewedOrder } = await import("@/lib/content-factory/v2/reviewedOrders");
    const registry = JSON.parse(readFileSync("curriculum/factory-orders/reviewed-orders.json", "utf8"));
    const entry = registry.orders.find((o: any) => o.orderId === "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1");
    expect(entry.orderSha256).toBe("c6fcf02c9cbed106ee0663e46e33151c7d7a040fbcd908a2e065a91a2c2c4d7b");
    expect(createHash("sha256").update(readFileSync(entry.orderPath)).digest("hex")).toBe(entry.orderSha256);
    expect(entry.review.academic).toMatchObject({ status: "ACCEPTED", reviewedOrderSha256: entry.orderSha256 });
    const technical = entry.review.technical;
    expect(technical).toEqual({
      status: "ATLAS_PASS",
      reviewedSourceCommit: "d00646efe9989a133d510c3788f3c6c6f9fb259f",
      verdict: {
        path: "artifacts/v4-coordination/ATLAS-A6-D00646EF-ATLAS-PASS-20261214.md",
        sha256: "3409a39ce8d7e62a60fda497d5c49df82a8f2b3fe6843181e58f27e703b31658",
      },
    });
    const review = entry.review.academic.review;
    expect(review).toEqual({ path: "artifacts/authoring-drafts/reviews/GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1-v11-ACADEMIC-ACCEPT-20261213.md", sha256: "45267f948e0a386e7f5645320ba7e59d3359b21d5111b2765d23d6e1f8a27ba0" });
    // Both papers are internal and are not in Git: their path and hash are recorded, and the text is compared where a copy exists.
    if (existsSync(technical.verdict.path)) {
      const verdict = readFileSync(technical.verdict.path);
      expect(createHash("sha256").update(verdict).digest("hex")).toBe(technical.verdict.sha256);
      expect(verdict.toString()).toContain(technical.reviewedSourceCommit);
      expect(verdict.toString()).toContain(entry.orderSha256);
    }
    if (existsSync(review.path)) {
      expect(createHash("sha256").update(readFileSync(review.path)).digest("hex")).toBe(review.sha256);
      expect(readFileSync(review.path, "utf8")).toContain("REVIEW RESULT: ACCEPT SPECIFICATION FOR GENERATION");
    }
    expect(registry.orders.find((o: any) => o.orderId === "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3").review.academic.note).toMatch(/^REVISE \(ChatGPT 2026-12-07\)/);
    // Without the review paper the order cannot be resolved, so no run can start; with it, the order resolves.
    const resolve = () => resolveReviewedOrder("GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", { repositoryCommit: "0".repeat(40), registry }).entry.orderId;
    if (existsSync(review.path)) expect(resolve()).toBe("GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1");
    else expect(resolve).toThrow("review_evidence_missing");
  });
});

describe("superseded order versions (CoS 12-07)", () => {
  it("RET3 can never be resolved, adopted or made live-eligible, even if its academic status later reads ACCEPTED", async () => {
    const { resolveReviewedOrder, SUPERSEDED_ORDERS } = await import("@/lib/content-factory/v2/reviewedOrders");
    expect(SUPERSEDED_ORDERS["GO-G04-MATH-FRACTIONS-OBJ4-T-RET3"].by).toBe("GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1");
    const registry = JSON.parse(readFileSync("curriculum/factory-orders/reviewed-orders.json", "utf8"));
    const ret3 = registry.orders.find((o: any) => o.orderId === "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3");
    ret3.review.academic = { status: "ACCEPTED", reviewer: "x", reviewedOrderSha256: ret3.orderSha256, review: { path: "artifacts/authoring-drafts/reviews/x.md", sha256: "0".repeat(64) } };
    expect(() => resolveReviewedOrder("GO-G04-MATH-FRACTIONS-OBJ4-T-RET3", { repositoryCommit: "0".repeat(40), registry }))
      .toThrow("order_superseded:GO-G04-MATH-FRACTIONS-OBJ4-T-RET3:by:GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1");
  });
  it("the live entry refuses a superseded order before any key", async () => {
    const { authorizeLiveRun, parseLiveArguments, LIVE_ALLOCATIONS_SCHEMA_VERSION } = await import("@/scripts/content-factory-v4/liveRunCli");
    const day = "2026-12-07", SHA = "a".repeat(40);
    const loadKeys = (await import("vitest")).vi.fn();
    const args = ["--live", "--order", "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3", "--allocation", "A", "--budget-usd", "5",
      "--providers", "author=openai,evaluate=anthropic,critique=anthropic", "--env-file", ".env.factory.local", "--out", "artifacts/factory-live/run-x"];
    await expect(authorizeLiveRun(parseLiveArguments(args), { repositoryCommit: SHA, today: day, loadKeys,
      allocations: { schemaVersion: LIVE_ALLOCATIONS_SCHEMA_VERSION, approvalId: "T", capUsd: 50, validFrom: day, validTo: day,
        allocations: [{ id: "A", orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3", sourceCommit: SHA, usd: 10, status: "AVAILABLE" }] } })).rejects.toThrow("order_superseded");
    expect(loadKeys).not.toHaveBeenCalled();
  });
});

describe("scoring basis (owner ChatGPT REVISE of AR1 v7, C4)", () => {
  it("an unknown scoring basis token is refused by the schema", () => {
    expect(governedOrderSchema.safeParse(mutate((o) => { o.requirements.assessments[0].markingAuthority.scoringPolicy = "HOLISTIC: anything"; })).success).toBe(false);
  });
  it("a keyed assessment binds the answer-key version, never the rubric version", () => {
    const keyed = (o: any) => { const a = o.requirements.assessments[0]; a.rubricRequired = false; a.keyRequired = true;
      a.markingAuthority.scoringPolicy = "KEYED: answer key"; a.markingAuthority.bindTo = ["learnerId", "attemptId", "exactContentVersion", "answerKeyVersion", "markingPolicy"]; };
    expect(() => build(mutate((o) => { keyed(o); o.requirements.assessments[0].markingAuthority.bindTo.splice(3, 1); }))).toThrow(/marking_binding_missing:.*:answerKeyVersion/);
    expect(() => build(mutate((o) => { keyed(o); o.requirements.assessments[0].markingAuthority.bindTo.push("rubricVersion"); }))).toThrow(/marking_binding_unused:.*:rubricVersion/);
  });
});
