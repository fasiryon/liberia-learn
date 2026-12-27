/**
 * Owner 2026-11-18: G4 Fractions governed factory proof (obj4, regular lesson). Mocked providers only: no key, no network,
 * no spend. Proves, on the EXISTING factory path:
 *   1. the real governed objective, prerequisites and misconception load from the authority (not from the order);
 *   2. the order cannot invent an objective or a misconception, cannot skip the governed one, and must plan at least two
 *      distinct detection representations (owner academic ruling);
 *   3. the objective-to-evidence plan passes the existing Package Contract v2 gate unchanged (valid, every component);
 *   4. the existing runModelFactory receives the same governed context and refuses off-objective generated content.
 * Pending (not faked): mocked VALID generation needs authored obj4 mock outputs (lesson candidate + items); GAM item
 * design (T2); D-RET for delayed/transfer/extension delivery; academic (ChatGPT) and technical (Atlas) acceptance.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { replayModelProof, runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { answerStatements, findAnswerLeaks, findAnswerMarkerLeaks } from "@/lib/content-factory/v2/answerSeparation";
import { loadReviewedOrderRegistry, resolveReviewedOrder, type ReviewedOrderRegistry } from "@/lib/content-factory/v2/reviewedOrders";
import { G4_FRACTIONS_CANONICAL, G4_FRACTIONS_R2_ROOT, loadCanonicalMaterials } from "./fixtures/factory/g4FractionsCanonical";
import { buildGovernedFixtureProof, parseProofArguments } from "@/scripts/content-factory-v4/modelProofCli";
import { buildGenerationBrief } from "@/lib/curriculum/v2/pipeline";
import { mockProviders } from "./fixtures/factory/mockProviders";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order.json";
const OBJ4 = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4";
const SIGNAL = "g4-fractions-numerator-denominator-reversal";
const COMMIT = "357f6528".padEnd(40, "0");
const build = (mutate?: (order: Record<string, any>) => void) => {
  const order = JSON.parse(readFileSync(ORDER, "utf8"));
  mutate?.(order);
  return buildGovernedOrder({ orderPath: ORDER, repositoryCommit: COMMIT, orderBytes: mutate ? JSON.stringify(order) : undefined });
};

describe("1. governed authority, not the order, supplies objectives and misconceptions", () => {
  it("loads obj4's authority statement, its concept, no prerequisites, and the governed reversal signal (LESSON scope)", () => {
    const { blueprint, context } = build();
    // The statement comes from the ACTIVE MOE source (the synthetic fixture in the sandbox); the real wording is asserted
    // only where the real file is the active source.
    const active = context.objectives[0].statement;
    expect(blueprint.objectives).toEqual([expect.objectContaining({ id: OBJ4, statement: active, sourcePointer: OBJ4, mapping: "SOURCE_PINNED", scope: "REQUIRED" })]);
    if (existsSync("curriculum/structured/moe-structured-v1.json") && !process.env.MOE_STRUCTURED_PATH) expect(active).toBe("Find parts of a set.");
    expect(context.objectives[0].conceptIds).toEqual(["g4-fractions-equal-parts"]);
    expect(context.prerequisiteConceptIds).toEqual([]);
    expect(context.governedMisconceptions.map((m) => [m.signalId, m.scope])).toEqual([[SIGNAL, "LESSON"]]);
    expect(blueprint.misconceptions).toEqual([expect.objectContaining({ id: SIGNAL, objectiveId: OBJ4, description: context.governedMisconceptions[0].label })]);
    expect(blueprint.packageRequirements!.misconceptions).toEqual([SIGNAL]);
  });
  it("pins the MOE source, the release identity and the exact order bytes", () => {
    const { blueprint, orderPin } = build();
    expect(blueprint.sources.map((s) => s.id)).toEqual(["moe-structured-v1", "lr-moe-g4-math-fractions-2026.1", "GO-G04-MATH-FRACTIONS-OBJ4-T"]);
    expect(blueprint.packageRequirements!.sourceSpec).toEqual(orderPin);
  });
  it("the writer's brief for this context carries the signal and no answer data", () => {
    const brief = JSON.stringify(buildGenerationBrief(build().context));
    expect(brief).toContain(SIGNAL);
    expect(brief).not.toMatch(/selectedAnswerIndex|bindingId/);
  });
});

describe("2. the order cannot bypass the authority (refusals)", () => {
  it("refuses an objective that is not a governed MOE objective", () => {
    expect(() => build((o) => { o.authority.objectiveIds = ["moe-math-g4-s1-p3-number-theory-and-fraction-act1"]; })).toThrow(/objective_not_an_objective/);
  });
  it("refuses a misconception the catalogue does not govern", () => {
    expect(() => build((o) => { o.misconceptions["invented-misconception"] = { ...o.misconceptions[SIGNAL] }; })).toThrow(/misconception_not_governed:invented-misconception/);
  });
  it("refuses an order that leaves the governed LESSON-scope misconception unmapped", () => {
    expect(() => build((o) => { delete o.misconceptions[SIGNAL]; })).toThrow(/misconception_unmapped/);
  });
  it("refuses fewer than two distinct detection representations (one correct response never resolves it)", () => {
    expect(() => build((o) => { delete o.evidence.find((e: any) => e.id === "g4-frac-obj4-quiz-selected").misconceptionDetection; })).toThrow(/misconception_detection_insufficient/);
    expect(() => build((o) => { o.evidence.find((e: any) => e.id === "g4-frac-obj4-quiz-selected").misconceptionDetection.representation = "COUNTERS_SET"; })).toThrow(/misconception_detection_insufficient/);
  });
  it("refuses a release that is not governed", () => {
    expect(() => build((o) => { o.authority.releaseId = "not-a-release"; })).toThrow(/release_not_governed/);
  });
});

describe("3. the objective-to-evidence plan passes the existing Package Contract v2 gate", () => {
  it("is valid with every component present; timed components are D-RET delivery-pending (never live-eligible yet)", () => {
    const v = validatePackagePlan(build().blueprint);
    expect(v.problems).toEqual([]);
    expect(v.valid).toBe(true);
    expect(v.components).toMatchObject({ LESSON: "PRESENT", CLASSWORK: "PRESENT", QUIZ: "PRESENT", HOMEWORK: "PRESENT", RETENTION_REVIEW: "PRESENT",
      TRANSFER_TASK: "PRESENT", EXTENSION: "PRESENT", REASONING_TASK: "PRESENT", TEACHER_RESOURCES: "PRESENT", PREREQUISITE_DIAGNOSTIC: "NOT_APPLICABLE" });
    expect(v.deliveryPending).toEqual(["D-RET:g4-frac-obj4-transfer-new", "D-RET:g4-frac-obj4-extension-optional"]); // step 5: the 7-day retention task is bound to D-RET
  });
  it("the same gate still refuses when evidence is removed (the gate was not weakened)", () => {
    const v = validatePackagePlan(build((o) => { o.evidence = o.evidence.filter((e: any) => e.resourceId !== "g4-frac-obj4-transfer"); }).blueprint);
    expect(v.valid).toBe(false);
    expect(v.problems).toContain("component_missing:TRANSFER_TASK");
  });
});

describe("4. the existing factory runs the governed order with mocked providers (no network, no spend)", () => {
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
  it("test 8: a multiplication mock lesson served for the Fractions order is rejected before storing any artifact", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try {
      const { blueprint, context } = build();
      const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, context, roleProviders, critiqueProvider: "grok", complete: mockProviders(blueprint),
        recordedAt: "2026-11-18T00:00:00.000Z", budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } } as ModelFactoryInput);
      expect(proof.result.status).toBe("FAILED");
      expect(proof.result.artifacts).toEqual([]);
      const failure = proof.result.events.find((e) => e.status === "FAILED")!;
      expect(failure.role).toBe("LESSON_AUTHOR");
      expect(failure.error).toMatch(/^factory_lesson_rejected:.*objective_unknown/);
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
});

/**
 * B1 positive path on the canonical AU-3 r3 materials (academic content ACCEPTED 2026-11-20; not yet a governed,
 * importable fixture), so they are NOT imported into the repository. The block runs only when
 * G4_FRACTIONS_R2_DIR points at `artifacts/authoring-drafts/g4-math-pilot-input-r3`; loadCanonicalMaterials fails closed on
 * any identity mismatch or a second candidate. Files are pinned by ROLE + FIELD in a TEST-ONLY synthetic acceptance in a
 * temp root, and run through the real CLI path (resolveReviewedOrder -> runModelFactory -> runPackageV2 -> checkPackageV2).
 * A PASS is engineering evidence only, never academic acceptance.
 */
const R2_DIR = process.env.G4_FRACTIONS_R2_DIR;
const REVIEW = "artifacts/authoring-drafts/reviews/TEST-ONLY-synthetic-acceptance.md";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** The order version under test: the accepted v1, or the prepared RET3 version (retention-7d: 3; pending review). */
const VERSIONS = { V1: { index: 0, path: ORDER }, RET3: { index: 1, path: "curriculum/factory-orders/g4-fractions-obj4/order-ret3.json" } } as const;

async function runCanonical(version: keyof typeof VERSIONS) {
  const root = mkdtempSync(path.join(tmpdir(), "ll-g4-frac-"));
  const put = (file: string, bytes: string) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), bytes); return { path: file, sha256: sha(bytes) }; };
  const orderBytes = readFileSync(VERSIONS[version].path, "utf8");
  put(VERSIONS[version].path, orderBytes);
  const review = put(REVIEW, "TEST-ONLY synthetic acceptance for an engineering harness run. NOT an academic review.\n");
  const materials = loadCanonicalMaterials(R2_DIR!).map((m) => ({ role: m.role, field: m.field, ...put(`${G4_FRACTIONS_R2_ROOT}/${m.file}`, m.bytes) }));
  const entry = structuredClone(loadReviewedOrderRegistry().orders[VERSIONS[version].index]);
  const registry: ReviewedOrderRegistry = { schemaVersion: "factory-reviewed-orders/1.0.0", orders: [{ ...entry, materials,
    review: { ...entry.review, academic: { status: "ACCEPTED", reviewer: "TEST-ONLY", reviewedOrderSha256: sha(orderBytes), review } } }] };
  const evidence = await buildGovernedFixtureProof(parseProofArguments(["--order", entry.orderId]), { repositoryCommit: COMMIT, registry, pinnedFilesRoot: root });
  return { materials, evidence, proof: evidence.factory };
}
const summary = (r: Awaited<ReturnType<typeof runCanonical>>) => JSON.stringify({ materials: r.materials, status: r.proof.result.status, check: r.proof.packageCheck.status,
  problems: r.proof.packageCheck.problems, counts: r.proof.packageCheck.counts, failed: r.proof.result.events.filter((e) => e.status === "FAILED").map((e) => [e.role, e.error]),
  liveEligible: r.proof.liveEligible, proofHash: r.proof.proofHash }, null, 1);

describe("5a. canonical-materials loader fails closed (no env needed)", () => {
  const fakeRoot = () => {
    const d = path.join(mkdtempSync(path.join(tmpdir(), "ll-r2-")), ...G4_FRACTIONS_R2_ROOT.split("/"));
    mkdirSync(path.join(d, "fixture/teacher-only"), { recursive: true });
    for (const m of G4_FRACTIONS_CANONICAL) writeFileSync(path.join(d, m.file), "{}");
    return d;
  };
  it("refuses bytes that are not the approved identity", () => { expect(() => loadCanonicalMaterials(fakeRoot())).toThrow(/identity_mismatch:fixture\/lesson-candidate.json/); });
  it("refuses a second lesson candidate anywhere in the r2 tree (never picks one)", () => {
    const d = fakeRoot();
    mkdirSync(path.join(d, "mock-outputs"));
    writeFileSync(path.join(d, "mock-outputs/obj4-lesson-candidate.json"), "{}");
    expect(() => loadCanonicalMaterials(d)).toThrow(/multiple_canonical_candidates:mock-outputs\/obj4-lesson-candidate.json/);
  });
  it("refuses any folder other than the approved r2 folder", () => { expect(() => loadCanonicalMaterials(mkdtempSync(path.join(tmpdir(), "ll-x-")))).toThrow("not_the_approved_r2_folder"); });
  it("the registry refuses a duplicated material role and a missing payload field", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ll-roles-"));
    const put = (file: string, bytes: string) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), bytes); return { path: file, sha256: sha(bytes) }; };
    const orderBytes = readFileSync(ORDER, "utf8"); put(ORDER, orderBytes);
    const review = put(REVIEW, "TEST-ONLY\n");
    const a = put("artifacts/authoring-drafts/x/a.json", JSON.stringify({ candidate: {} })), b = put("artifacts/authoring-drafts/x/b.json", JSON.stringify({ other: {} }));
    const entry = structuredClone(loadReviewedOrderRegistry().orders[0]);
    const reg = (materials: ReviewedOrderRegistry["orders"][number]["materials"]): ReviewedOrderRegistry => ({ schemaVersion: "factory-reviewed-orders/1.0.0", orders: [{ ...entry, materials,
      review: { ...entry.review, academic: { status: "ACCEPTED", reviewer: "TEST-ONLY", reviewedOrderSha256: sha(orderBytes), review } } }] });
    expect(() => resolveReviewedOrder(entry.orderId, { repositoryCommit: COMMIT, pinnedFilesRoot: root, registry: reg([{ role: "LESSON_CANDIDATE", field: "candidate", ...a }, { role: "LESSON_CANDIDATE", field: "candidate", ...a }]) })).toThrow("material_role_duplicated:LESSON_CANDIDATE");
    expect(() => resolveReviewedOrder(entry.orderId, { repositoryCommit: COMMIT, pinnedFilesRoot: root, registry: reg([{ role: "LESSON_CANDIDATE", field: "candidate", ...b }]) })).toThrow("material_field_missing:LESSON_CANDIDATE:candidate");
  });
});

describe.skipIf(!R2_DIR)("5. mocked Fractions generation on the canonical AU-3 r3 materials (academic content accepted; not a governed fixture)", () => {
  it("with the GOVERNED order (retention-7d: 1 item) the 3 authored retention items are not truncated to fit", async () => {
    const r = await runCanonical("V1");
    console.log("GOVERNED_ORDER " + summary(r));
    expect(r.proof.packageCheck.status).not.toBe("PASS");
  });
  it("with the prepared RET3 order version (retention-7d: 3 items; pending review), the unchanged gates decide: today the V4 path refuses the 1.0.0 candidate (test 9)", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try {
      const r = await runCanonical("RET3");
      console.log("PROPOSED_ORDER " + summary(r));
      expect(network).not.toHaveBeenCalled();
      expect(r.evidence).toMatchObject({ liveModelCalls: 0, liveSpendUsd: 0 });
      expect(r.proof.liveEligible).toBe(false);
      expect((r.proof as { authority: string }).authority).toBe("AI_DRAFT_ONLY");
      const lessonPrompt = JSON.stringify(r.proof.transcript.filter((t) => t.request.aiUsage?.requestType === "curriculum_v2_lesson").map((t) => t.request.messages));
      expect(lessonPrompt).toContain(SIGNAL);
      expect(lessonPrompt).not.toMatch(/selectedAnswerIndex|bindingId|correctOptionId|correctIndex|acceptedAnswers/);
      expect(await replayModelProof(r.proof)).toEqual(r.proof);
      // CURRENT STATE (2026-11-19, r2 identities pinned in g4FractionsCanonical.ts): the canonical candidate is written to
      // candidate-lesson-v2/1.0.0, and the governed V4 path refuses it before any artifact is stored. Nothing is stored and
      // the gate is not weakened. When the drafter's next revision is pinned, replace this with the PASS expectation.
      expect(r.proof.result.artifacts).toEqual([]);
      expect(r.proof.result.events.find((e) => e.status === "FAILED")).toMatchObject({ role: "LESSON_AUTHOR", error: "factory_lesson_rejected:candidate_contract_not_v4" });
    } finally { network.mockRestore(); }
  });
  it("teacher-only answer separation on the canonical candidate (AU-3R1 item 2)", () => {
    const [lesson, items] = loadCanonicalMaterials(R2_DIR!).map((m) => JSON.parse(m.bytes)[m.field]);
    const independent = Object.entries(items as Record<string, Parameters<typeof answerStatements>[0][]>).filter(([task]) => !task.includes("-cw-"));
    const answers = independent.flatMap(([task, list]) => list.map((item, n) => ({ itemId: `${task}-item-${n + 1}`, statements: answerStatements(item) })));
    const leaks = [...findAnswerLeaks(lesson, answers), ...findAnswerMarkerLeaks(lesson)];
    if (leaks.length) console.log("LEAKS " + JSON.stringify(leaks, null, 1));
    expect(leaks).toEqual([]);
  });
});
