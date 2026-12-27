/**
 * Owner 2026-11-19 B3 + §2: the factory command accepts a governed order ONLY through the reviewed-order registry.
 * Positive cases use a TEST-ONLY synthetic acceptance written to a temp directory (never the committed registry, which
 * holds the Fractions order as PENDING_ACADEMIC_REVIEW). No network, no key, no spend.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadReviewedOrderRegistry, resolveReviewedOrder, type ReviewedOrderRegistry } from "@/lib/content-factory/v2/reviewedOrders";
import { buildFixtureProof, buildGovernedFixtureProof, parseProofArguments } from "@/scripts/content-factory-v4/modelProofCli";

const ORDER_ID = "GO-G04-MATH-FRACTIONS-OBJ4-T";
const ORDER_PATH = "curriculum/factory-orders/g4-fractions-obj4/order.json";
const REVIEW_PATH = "artifacts/authoring-drafts/reviews/TEST-ONLY-synthetic-acceptance.md";
const COMMIT = "357f6528".padEnd(40, "0");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const committed = () => loadReviewedOrderRegistry();

/** A temp root holding the pinned files, and a registry that (synthetically) accepts exactly those bytes. */
function accepted(mutateOrder?: (o: Record<string, any>) => void, mutateEntry?: (e: Record<string, any>) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "ll-reviewed-order-"));
  const order = JSON.parse(readFileSync(ORDER_PATH, "utf8"));
  mutateOrder?.(order);
  const orderBytes = mutateOrder ? JSON.stringify(order) : readFileSync(ORDER_PATH, "utf8");
  const review = "TEST-ONLY synthetic academic acceptance. Not a real review; never committed to the registry.\n";
  for (const [file, bytes] of [[ORDER_PATH, orderBytes], [REVIEW_PATH, review]]) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), bytes); }
  const entry: Record<string, any> = structuredClone(committed().orders[0]);
  entry.orderSha256 = sha(orderBytes);
  entry.review.academic = { status: "ACCEPTED", reviewer: "TEST-ONLY", reviewedOrderSha256: sha(orderBytes), review: { path: REVIEW_PATH, sha256: sha(review) } };
  mutateEntry?.(entry);
  return { root, registry: { schemaVersion: "factory-reviewed-orders/1.0.0", orders: [entry] } as ReviewedOrderRegistry };
}
const resolve = (x: ReturnType<typeof accepted>, id = ORDER_ID) => resolveReviewedOrder(id, { repositoryCommit: COMMIT, registry: x.registry, pinnedFilesRoot: x.root });

describe("1. the committed registry: exact release identity, and the Fractions order is not yet accepted", () => {
  it("pins the exact order bytes and the governed 2026.1 release identity", () => {
    const [entry] = committed().orders;
    expect(entry).toMatchObject({ orderId: ORDER_ID, releaseId: "lr-moe-g4-math-fractions-2026.1", objectiveIds: ["moe-math-g4-s1-p3-number-theory-and-fraction-obj4"] });
    expect(entry.orderSha256).toBe(sha(readFileSync(ORDER_PATH, "utf8")));
    expect(entry.review.academic.status).toBe("PENDING_ACADEMIC_REVIEW");
  });
  it("refuses the unreviewed order (test 3)", () => {
    expect(() => resolveReviewedOrder(ORDER_ID, { repositoryCommit: COMMIT })).toThrow("reviewed_order_refused:order_review_not_accepted");
  });
  it("refuses an order id that is not registered, and a registry path outside the authorized root", () => {
    expect(() => resolveReviewedOrder("GO-G04-MATH-INVENTED", { repositoryCommit: COMMIT })).toThrow("order_not_registered");
    expect(() => resolve(accepted(undefined, (e) => { e.orderPath = "curriculum/factory-orders/../../etc/order.json"; }))).toThrow(/path_outside_authorized_root/);
    expect(() => resolve(accepted(undefined, (e) => { e.review.academic.review.path = "artifacts/other/review.md"; }))).toThrow(/path_outside_authorized_root/);
  });
});

describe("2. accepted only when every identity matches (synthetic acceptance in a temp root)", () => {
  it("accepts the correct release + reviewed exact bytes, and returns a gate-valid governed blueprint (test 1)", () => {
    const out = resolve(accepted());
    expect(out.blueprint.objectives.map((o) => o.id)).toEqual(["moe-math-g4-s1-p3-number-theory-and-fraction-obj4"]);
    expect(out.context.governedMisconceptions.map((m) => m.signalId)).toEqual(["g4-fractions-numerator-denominator-reversal"]);
    expect(out.blueprint.sources.find((s) => s.id === "lr-moe-g4-math-fractions-2026.1")!.sha256).toBe(out.entry.releaseIdentity);
  });
  it("rejects a wrong or mismatched release (test 2)", () => {
    expect(() => resolve(accepted(undefined, (e) => { e.releaseIdentity = "0".repeat(64); }))).toThrow("release_identity_mismatch");
    expect(() => resolve(accepted(undefined, (e) => { e.releaseId = "lr-moe-g4-math-fractions-2026.2"; }))).toThrow("order_release_mismatch");
    expect(() => resolve(accepted((o) => { o.authority.releaseId = "lr-moe-g4-math-fractions-2026.2"; }, (e) => { e.releaseId = "lr-moe-g4-math-fractions-2026.2"; }))).toThrow("release_not_governed");
  });
  it("rejects changed order bytes, a review of other bytes, missing or altered review evidence, and an objective mismatch", () => {
    const x = accepted();
    writeFileSync(path.join(x.root, ORDER_PATH), readFileSync(ORDER_PATH, "utf8") + " ");
    expect(() => resolve(x)).toThrow("order_bytes_mismatch");
    expect(() => resolve(accepted(undefined, (e) => { e.review.academic.reviewedOrderSha256 = "1".repeat(64); }))).toThrow("order_review_for_other_bytes");
    const y = accepted(); writeFileSync(path.join(y.root, REVIEW_PATH), "edited after review");
    expect(() => resolve(y)).toThrow("review_evidence_bytes_mismatch");
    expect(() => resolve(accepted(undefined, (e) => { e.review.academic.review.path = "artifacts/authoring-drafts/reviews/absent.md"; }))).toThrow("review_evidence_missing");
    expect(() => resolve(accepted(undefined, (e) => { e.objectiveIds = ["moe-math-g4-s1-p3-number-theory-and-fraction-obj5"]; }))).toThrow("order_objective_binding_mismatch");
  });
  it("line endings (Atlas item): the committed order is LF under .gitattributes; a CRLF rewrite of the same text fails closed", () => {
    const lf = readFileSync(ORDER_PATH, "utf8");
    expect(lf.includes("\r")).toBe(false);
    expect(sha(lf)).toBe(committed().orders[0].orderSha256);
    const x = accepted();
    writeFileSync(path.join(x.root, ORDER_PATH), lf.replace(/\n/g, "\r\n"));
    expect(() => resolve(x)).toThrow("order_bytes_mismatch");
  });
  it("rejects a reviewed order that is missing academic evidence: the unchanged package gate and detection rule still apply (test 4)", () => {
    expect(() => resolve(accepted((o) => { o.evidence = o.evidence.filter((e: any) => e.resourceId !== "g4-frac-obj4-transfer"); }))).toThrow(/order_package_plan_invalid:.*component_missing:TRANSFER_TASK/);
    expect(() => resolve(accepted((o) => { delete o.evidence.find((e: any) => e.id === "g4-frac-obj4-quiz-selected").misconceptionDetection; }))).toThrow(/misconception_detection_insufficient/);
  });
  it("refuses unpinned or tampered materials", () => {
    const x = accepted(undefined, (e) => { e.materials = [{ role: "AUTHORED_ITEMS", field: "AUTHORED", path: "artifacts/authoring-drafts/x/authored-items.json", sha256: "2".repeat(64) }]; });
    expect(() => resolve(x)).toThrow("material_missing");
  });
});

describe("3. the factory command (no network, no spend)", () => {
  it("parses a governed order id but still refuses live mode; the multiplication default is unchanged", () => {
    expect(parseProofArguments(["--order", ORDER_ID])).toMatchObject({ mode: "FIXTURE", order: ORDER_ID });
    expect(parseProofArguments([])).toMatchObject({ order: "GO-G04-P1-MATH-U1" });
    expect(() => parseProofArguments(["--order", "../order.json"])).toThrow();
    expect(() => parseProofArguments(["--order", ORDER_ID, "--live"])).toThrow("factory_live_execution_not_authorized");
  });
  it("refuses the unreviewed Fractions order before any call, and refuses a reviewed order without reviewed materials", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try {
      const options = parseProofArguments(["--order", ORDER_ID]);
      await expect(buildGovernedFixtureProof(options, { repositoryCommit: COMMIT })).rejects.toThrow("order_review_not_accepted");
      const x = accepted();
      await expect(buildGovernedFixtureProof(options, { repositoryCommit: COMMIT, registry: x.registry, pinnedFilesRoot: x.root })).rejects.toThrow("governed_order_reviewed_materials_missing");
      await expect(buildFixtureProof(options)).rejects.toThrow("factory_fixture_order_not_recipe");
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
});

describe("4. owner 2026-11-20 decision 2: the retention-7d 1 -> 3 order version (prepared, not adopted)", () => {
  const RET3 = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3";
  const RET3_PATH = "curriculum/factory-orders/g4-fractions-obj4/order-ret3.json";
  it("differs from the accepted order in exactly the orderId and the retention item count; the accepted bytes are unchanged", () => {
    const v1 = JSON.parse(readFileSync(ORDER_PATH, "utf8")), v2 = JSON.parse(readFileSync(RET3_PATH, "utf8"));
    expect(sha(readFileSync(ORDER_PATH, "utf8"))).toBe("0dee17e9b9540ea8409fdcee6a8bc90acf5a7aa1fd110ee49631b8db9c0edc76");
    expect(v2.orderId).toBe(RET3);
    expect(v2.evidence.find((e: any) => e.id === "g4-frac-obj4-retention-7d").items).toBe(3);
    v2.orderId = v1.orderId; v2.evidence.find((e: any) => e.id === "g4-frac-obj4-retention-7d").items = 1;
    expect(v2).toEqual(v1);
    const entry = committed().orders.find((o) => o.orderId === RET3)!;
    expect(entry.orderSha256).toBe(sha(readFileSync(RET3_PATH, "utf8")));
    expect(entry.review).toMatchObject({ academic: { status: "PENDING_ACADEMIC_REVIEW" }, technical: "PENDING_ATLAS" });
  });
  it("RET3 is superseded (CoS 12-07): refused even under a TEST-ONLY synthetic acceptance; its successor AR1 resolves under one with 3 retention items", () => {
    const AR1 = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", AR1_PATH = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
    const synthetic = (id: string, file: string, edit?: (o: any) => void) => {
      const root = mkdtempSync(path.join(tmpdir(), "ll-ret3-"));
      const raw = readFileSync(file, "utf8"), bytes = edit ? JSON.stringify((() => { const o = JSON.parse(raw); edit(o); return o; })()) : raw, review = "TEST-ONLY synthetic acceptance.\n";
      for (const [f, b] of [[file, bytes], [REVIEW_PATH, review]]) { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), b); }
      const entry: any = structuredClone(committed().orders.find((o) => o.orderId === id)!);
      entry.orderSha256 = sha(bytes);
      entry.review.academic = { status: "ACCEPTED", reviewer: "TEST-ONLY", reviewedOrderSha256: sha(bytes), review: { path: REVIEW_PATH, sha256: sha(review) } };
      return () => resolveReviewedOrder(id, { repositoryCommit: COMMIT, pinnedFilesRoot: root, registry: { schemaVersion: "factory-reviewed-orders/1.0.0", orders: [entry] } });
    };
    expect(() => resolveReviewedOrder(RET3, { repositoryCommit: COMMIT })).toThrow("order_superseded");
    expect(synthetic(RET3, RET3_PATH)).toThrow("order_superseded:" + RET3 + ":by:" + AR1);
    // Owner 2026-12-13: AR1 v11 academically ACCEPTED (committed record, pinned review). It now resolves from the REAL registry.
    // The real review paper is internal and not in Git: without it the order is refused, with it the order resolves.
    const paper = loadReviewedOrderRegistry().orders.find((o) => o.orderId === AR1)!.review.academic;
    if (paper.status !== "ACCEPTED") throw new Error("AR1 review record missing");
    if (existsSync(paper.review.path)) expect(resolveReviewedOrder(AR1, { repositoryCommit: COMMIT }).entry.review.academic.status).toBe("ACCEPTED");
    else expect(() => resolveReviewedOrder(AR1, { repositoryCommit: COMMIT })).toThrow("review_evidence_missing");
    // AR1 v5 (integrationRequirements {}; prose in decisions["integration.*"]) resolves keyless under the synthetic acceptance.
    expect(synthetic(AR1, AR1_PATH)().blueprint.assessmentPlan.find((t) => t.id === "g4-frac-obj4-retention-7d")!.itemIds).toHaveLength(3);
  });
});
