/**
 * Atlas Package V2 REVISE P2-2 and P2-3 (ATLAS-PACKAGE-V2-SOURCE-REVIEW-20261113).
 * P2-2: a rubric review must carry a reason per check (contract §5.2) and observable calibration (§5.1): the model answer
 * scored criterion by criterion at the top level and a constructed weak answer at the lowest level. Item-bound. Absent or
 * malformed evidence is rejected, never accepted as a claimed PASS. Prompt factory.v2.rubric-reviewer 1.1.0 (1.0.0 kept).
 * P2-3: TAUGHT_ONLY needs teaching evidence: the review input carries hash-bound excerpts of the generated lesson for the
 * item's objectives (no author rationale), a TAUGHT_ONLY PASS must cite excerpts from that input, and a rubric demanding
 * an untaught method is caught.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getPrompt } from "@/lib/ai/promptRegistry";
import "@/lib/content-factory/v2/modelExecutors";
import { RUBRIC_REVIEW_CHECKS, type RubricReviewInput, type RubricVerdict } from "@/lib/content-factory/v2/packageCheck";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, fixtureRubricReview, g4Base } from "./fixtures/factory/contractCompletePackage";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const pass = Object.fromEntries(RUBRIC_REVIEW_CHECKS.map((c) => [c, "PASS"])) as RubricVerdict;
const plan = () => contractCompletePlan(g4Base());
const RUBRIC_ITEM = /-reasoning-item-1$/;
async function problemsWith(reviewRaw: (input: RubricReviewInput) => unknown) {
  return (await contractCompletePackage(plan(), { reviewRaw })).check.problems;
}
const forItem = (edit: (r: ReturnType<typeof fixtureRubricReview>, input: RubricReviewInput) => unknown) =>
  (input: RubricReviewInput) => { const good = fixtureRubricReview(input, pass); return RUBRIC_ITEM.test(input.item.itemId) ? edit(good, input) : good; };
let target = "";
const capture = (input: RubricReviewInput) => { if (RUBRIC_ITEM.test(input.item.itemId)) target = input.item.itemId; return fixtureRubricReview(input, pass); };

describe("P2-3: the review input carries hash-bound taught excerpts (no author rationale)", () => {
  it("includes the generated lesson text for the item's objectives, each excerpt bound by sha256", async () => {
    let seen: RubricReviewInput | undefined;
    await contractCompletePackage(plan(), { reviewRaw: (input) => { seen ??= input; return fixtureRubricReview(input, pass); } });
    expect(seen!.taught.length).toBeGreaterThan(0);
    for (const t of seen!.taught) {
      expect(t.sha256).toBe(sha(t.text));
      expect(t.excerptId).not.toMatch(/rationale|authorNote/i);
    }
  });
});

describe("a complete structured review passes", () => {
  it("reason per check + top/low calibration + a cited taught excerpt -> no problems", async () => {
    expect(await problemsWith((input) => fixtureRubricReview(input, pass))).toEqual([]);
  });
});

describe("P2-2: absent or malformed evidence is rejected, never a claimed PASS", () => {
  it("the legacy bare PASS map is malformed", async () => {
    await problemsWith(capture);
    expect(await problemsWith(forItem(() => pass))).toContain(`rubric_review_malformed:${target}`);
  });
  it("a missing or empty reason is malformed", async () => {
    await problemsWith(capture);
    const noReason = forItem((r) => ({ ...r, checks: { ...r.checks, ALIGNMENT: { verdict: "PASS", reason: "" } } }));
    expect(await problemsWith(noReason)).toContain(`rubric_review_malformed:${target}`);
  });
  it("a review bound to another item is refused", async () => {
    await problemsWith(capture);
    expect(await problemsWith(forItem((r) => ({ ...r, itemId: `${r.itemId}-other` })))).toContain(`rubric_review_item_mismatch:${target}`);
  });
  it("criterion scores must cover exactly the rubric's criteria at real levels", async () => {
    await problemsWith(capture);
    const missing = forItem((r) => ({ ...r, calibration: { ...r.calibration, modelAnswer: { criterionScores: r.calibration.modelAnswer.criterionScores.slice(1) } } }));
    expect(await problemsWith(missing)).toContain(`rubric_review_calibration_invalid:${target}`);
    const offLevel = forItem((r) => ({ ...r, calibration: { ...r.calibration, weakAnswer: { ...r.calibration.weakAnswer,
      criterionScores: r.calibration.weakAnswer.criterionScores.map((c, i) => i === 0 ? { ...c, points: 0.5 } : c) } } }));
    expect(await problemsWith(offLevel)).toContain(`rubric_review_calibration_invalid:${target}`);
  });
  it("a calibration PASS contradicted by its own scores is refused", async () => {
    await problemsWith(capture);
    const topLow = forItem((r) => ({ ...r, calibration: { ...r.calibration, modelAnswer: { criterionScores: r.calibration.weakAnswer.criterionScores } } }));
    expect(await problemsWith(topLow)).toContain(`rubric_review_calibration_contradicts:${target}:TOP_LEVEL_CALIBRATION`);
    const lowHigh = forItem((r) => ({ ...r, calibration: { ...r.calibration, weakAnswer: { ...r.calibration.weakAnswer, criterionScores: r.calibration.modelAnswer.criterionScores } } }));
    expect(await problemsWith(lowHigh)).toContain(`rubric_review_calibration_contradicts:${target}:LOW_LEVEL_CALIBRATION`);
  });
});

describe("P2-3: TAUGHT_ONLY must be substantiated by the taught excerpts", () => {
  it("a TAUGHT_ONLY PASS with no citation, or citing an excerpt not in the input, is refused", async () => {
    await problemsWith(capture);
    expect(await problemsWith(forItem((r) => ({ ...r, taughtEvidence: [] })))).toContain(`rubric_review_taught_evidence_missing:${target}`);
    expect(await problemsWith(forItem((r) => ({ ...r, taughtEvidence: [{ excerptId: "lesson.invented", sha256: sha("invented") }] }))))
      .toContain(`rubric_review_taught_evidence_missing:${target}`);
  });
  it("negative case: a rubric demanding an untaught method is caught (the reviewer sees no taught support and returns REVISE)", async () => {
    let rubricText = "", taughtText = "", itemId = "";
    const run = await contractCompletePackage(plan(), {
      editAssessment: (kind, items, specs) => ({ items, specs: specs.map((s) => s.key.kind === "RUBRIC" && RUBRIC_ITEM.test(s.itemId)
        ? { ...s, key: { ...s.key, rubric: { ...s.key.rubric, criteria: s.key.rubric.criteria.map((c, i) => i === 0
          ? { ...c, levels: c.levels.map((l) => ({ ...l, descriptor: `${l.descriptor} Uses the lattice method.` })) } : c) } } } : s) }),
      reviewRaw: (input) => {
        if (!RUBRIC_ITEM.test(input.item.itemId)) return fixtureRubricReview(input, pass);
        itemId = input.item.itemId;
        rubricText = JSON.stringify(input.rubric); taughtText = input.taught.map((t) => t.text).join(" ");
        const taught = /lattice/i.test(taughtText);
        return fixtureRubricReview(input, { ...pass, TAUGHT_ONLY: taught ? "PASS" : "REVISE" });
      },
    });
    expect(rubricText).toMatch(/lattice method/);
    expect(taughtText).not.toMatch(/lattice/i);
    expect(run.check.problems).toContain(`rubric_review_revise:${itemId}:TAUGHT_ONLY`);
  });
});

describe("prompt registry: factory.v2.rubric-reviewer 1.1.0 asks for the structured evidence; 1.0.0 stays in history", () => {
  it("1.1.0 requires reasons, calibration with a weak answer, criterion scores and taught citations", () => {
    const p = getPrompt("factory.v2.rubric-reviewer", "1.1.0");
    for (const word of ["reason", "calibration", "weakAnswer", "criterionScores", "taughtEvidence", "itemVersion"]) expect(p.template, word).toContain(word);
    expect(p.template.trimEnd().endsWith("Input: {{brief}}")).toBe(true);
    expect(getPrompt("factory.v2.rubric-reviewer", "1.0.0").version).toBe("1.0.0");
  });
});
