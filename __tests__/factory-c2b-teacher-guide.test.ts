/**
 * M1 C2b ($0): section-level teacher guide (T2 D2 test list). Assembler cases run on the trusted assembler directly;
 * section retry runs through the real executor with the mock provider. Fixture text is marked FIXTURE and never
 * presented as AI output or as academic quality.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { assembleTeacherGuide, bytesDigest, renderTeacherGuideDocument, sectionContract, sectionInputDigest, teacherGuidePlan,
  TEACHER_SUPPORT_ID, teacherGuideCheckPhases, type RetainedUnit, type TeacherGuidePlan } from "@/lib/content-factory/v2/teacherGuide";
import { parseResourceDraft } from "@/lib/content-factory/v2/quality";
import { authoringContract } from "@/lib/content-factory/v2/authoringContract";
import { loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { fixtureTeacherGuideSection } from "./fixtures/factory/teacherGuideSections";
import { ar1ReferenceTeacherGuide } from "./fixtures/factory/reference/ar1TeacherGuide";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const GUIDE = "g4-frac-obj4-teacher-guide";
const ar1 = () => buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const LESSON_PIN = { id: "g4-frac-obj4-lesson", version: "1.0.0", contentHash: "a".repeat(64) };
const rules = () => loadOrderRules(ar1());
const plan = () => teacherGuidePlan(ar1(), GUIDE, LESSON_PIN, rules());
const PHASES = ["retrieval-and-misconception-check", "explicit-teaching", "guided-practice", "independent-classwork", "quiz-part-a"];
const SECRET = "SECRET-KEY-VALUE-7/12";
const RUN = "model-run-a";

function unit(p: TeacherGuidePlan, sectionId: string, edit?: (v: Record<string, any>) => void, attempt = 1, executionId = RUN): RetainedUnit {
  const value = fixtureTeacherGuideSection(p, sectionId) as Record<string, any>;
  edit?.(value);
  const bytes = JSON.stringify(value);
  return { sectionId, attempt, inputDigest: sectionInputDigest(p, sectionId), retainedBytes: bytes, outputDigest: bytesDigest(bytes),
    promptKey: "factory.v2.teacher_guide_section", promptVersion: "1.0.0", promptHash: "f".repeat(64), executionId, requestSha256: "e".repeat(64) };
}
const allUnits = (p: TeacherGuidePlan, edits: Record<string, (v: Record<string, any>) => void> = {}) => p.sections.map((s) => unit(p, s.sectionId, edits[s.sectionId]));
const assemble = (p: TeacherGuidePlan, units: RetainedUnit[], executionId = RUN) => assembleTeacherGuide(p, units, { protectedStrings: [SECRET], executionId });
const codesOf = (r: ReturnType<typeof assemble>) => (r.status === "ASSEMBLED" ? [] : r.codes);

describe("C2b canonical plan", () => {
  it("derives six units from the order: teacher-support untimed, then the five phases by exact id and minutes", () => {
    const p = plan();
    expect(p.sections.map((s) => [s.sectionId, s.minutes])).toEqual([[TEACHER_SUPPORT_ID, null], ...PHASES.map((x, i) => [x, i === 0 ? 5 : 10])]);
    expect(p.totalMinutes).toBe(45);
    expect(p.tasks.map((t) => t.taskResourceId)).toHaveLength(7);
    expect(p.tasks.find((t) => t.taskResourceId === "g4-frac-obj4-quiz")!.protectedReference).toEqual({ kind: "ANSWER_KEY", resourceId: "g4-frac-obj4-answer-key" });
    expect(p.tasks.find((t) => t.taskResourceId === "g4-frac-obj4-quiz-followup")!.protectedReference).toEqual({ kind: "RUBRIC", resourceId: "g4-frac-obj4-rubric" });
    expect(p.tasks.find((t) => t.taskResourceId === "g4-frac-obj4-extension")!.protectedReference).toBeNull();
  });
  it("phase roles and requirements come from the bound rules file; no rules means no roles (owner rule 5)", () => {
    const p = plan();
    expect(p.rulesSha256).toBe(rules()!.sha256);
    expect(teacherGuideCheckPhases(p)).toEqual({ explicitPhaseId: "explicit-teaching", guidedPhaseId: "guided-practice", noTeachingPhaseIds: ["independent-classwork", "quiz-part-a"] });
    const bare = teacherGuidePlan(ar1(), GUIDE, LESSON_PIN, null);
    expect(bare.sections.every((s) => s.role === null && s.requirement === null)).toBe(true);
    expect(teacherGuideCheckPhases(bare)).toBeNull();
    expect(bare.planDigest).not.toBe(p.planDigest);
  });
  it("is deterministic and binds the lesson: a different lesson pin changes the plan digest and every section input", () => {
    const a = plan(), b = plan();
    expect(a.planDigest).toBe(b.planDigest);
    const c = teacherGuidePlan(ar1(), GUIDE, { ...LESSON_PIN, contentHash: "b".repeat(64) }, rules());
    expect(c.planDigest).not.toBe(a.planDigest);
    for (const s of a.sections) expect(sectionInputDigest(c, s.sectionId)).not.toBe(sectionInputDigest(a, s.sectionId));
  });
  it("each section contract names its exact minutes, closure rule and (support only) the seven tasks", () => {
    const p = plan();
    expect(sectionContract(p, "quiz-part-a")).toContain("Include closure");
    expect(sectionContract(p, "guided-practice")).toContain("Do NOT include closure");
    expect(sectionContract(p, "explicit-teaching")).toContain("minutes = 10 exactly");
    // The checker withholds a guide that coaches in these phases, so the writer is told before a paid call.
    for (const id of ["independent-classwork", "quiz-part-a"]) expect(sectionContract(p, id)).toContain("never say how to answer");
    for (const id of ["explicit-teaching", "guided-practice"]) expect(sectionContract(p, id)).not.toContain("never say how to answer");
    expect(sectionContract(p, "guided-practice")).toContain("Each question has its own correction");
    expect(sectionContract(p, "explicit-teaching")).toContain("the lesson's own worked examples");
    expect(sectionContract(p, "explicit-teaching")).toContain("every equation is true");
    const support = sectionContract(p, TEACHER_SUPPORT_ID);
    for (const t of p.tasks) expect(support).toContain(t.taskResourceId);
    expect(() => sectionContract(p, "synthesis")).toThrow("teacher_guide_section_unplanned:synthesis");
  });
});

describe("C2b trusted assembler (T2 D2 list)", () => {
  it("assembles in plan order whatever the completion order, with six receipts, deterministically", () => {
    const p = plan();
    const units = allUnits(p);
    const shuffled = [units[3], units[0], units[5], units[1], units[4], units[2]];
    const a = assemble(p, shuffled), b = assemble(p, units);
    expect(a.status).toBe("ASSEMBLED");
    if (a.status !== "ASSEMBLED" || b.status !== "ASSEMBLED") return;
    expect(a.guide.phases.map((x) => x.sectionId)).toEqual(PHASES);
    expect(a.guide.sectionReceipts.map((r) => r.sectionId)).toEqual([TEACHER_SUPPORT_ID, ...PHASES]);
    expect(a.guide.assemblyDigest).toBe(b.guide.assemblyDigest);
    const doc = renderTeacherGuideDocument(a.guide, "Teacher guide");
    expect(JSON.stringify(doc)).toBe(JSON.stringify(renderTeacherGuideDocument(b.guide, "Teacher guide")));
    expect(() => parseResourceDraft({ id: GUIDE, version: "1.0.0", payload: doc })).not.toThrow();
    expect(doc.sections[0].heading).toMatch(/^Preface/);
    expect(doc.sections.at(-1)!.heading).toBe("Follow-up");
  });
  it("refuses a missing, duplicate or foreign section id", () => {
    const p = plan();
    const units = allUnits(p);
    expect(codesOf(assemble(p, units.slice(1)))).toEqual([`tg_section_missing:${TEACHER_SUPPORT_ID}`]);
    expect(codesOf(assemble(p, [...units, units[2]]))).toEqual(["tg_section_duplicate:explicit-teaching"]);
    expect(codesOf(assemble(p, [...units, { ...units[2], sectionId: "synthesis" }]))).toEqual([`tg_section_foreign:${GUIDE}`]); // extra section
  });
  it("refuses a stale lesson, a cross-run unit and tampered retained bytes", () => {
    const p = plan();
    const other = teacherGuidePlan(ar1(), GUIDE, { ...LESSON_PIN, contentHash: "c".repeat(64) }, rules());
    const stale = allUnits(p);
    stale[1] = unit(other, "retrieval-and-misconception-check"); // built for another lesson
    expect(codesOf(assemble(p, stale))).toEqual(["tg_section_stale_input:retrieval-and-misconception-check"]);
    const crossRun = allUnits(p);
    crossRun[2] = { ...unit(other, "explicit-teaching"), inputDigest: sectionInputDigest(p, "explicit-teaching") }; // digest relabelled
    expect(codesOf(assemble(p, crossRun))).toEqual(["tg_section_stale_plan:explicit-teaching"]);
    const tampered = allUnits(p);
    tampered[3] = { ...tampered[3], retainedBytes: tampered[3].retainedBytes.replace("FIXTURE", "EDITED!") };
    expect(codesOf(assemble(p, tampered))).toEqual(["tg_section_bytes_mismatch:guided-practice"]);
  });
  it("refuses swapped phase minutes and overflow past the phase budget", () => {
    const p = plan();
    expect(codesOf(assemble(p, allUnits(p, { "retrieval-and-misconception-check": (v) => { v.minutes = 10; }, "explicit-teaching": (v) => { v.minutes = 5; } }))))
      .toEqual(["tg_phase_minutes_mismatch:retrieval-and-misconception-check", "tg_phase_minutes_mismatch:explicit-teaching"]);
    expect(codesOf(assemble(p, allUnits(p, { "independent-classwork": (v) => { v.script[2].minutes = 10; } }))))
      .toEqual(["tg_phase_overbooked:independent-classwork"]);
  });
  it("refuses a missing administration task, a wrong typed reference and a duplicate task", () => {
    const p = plan();
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.appendix.administration.pop(); } }))))
      .toEqual([`tg_admin_task_missing:${TEACHER_SUPPORT_ID}`]);
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.appendix.administration[1].protectedReference = { kind: "PROTECTED_SPEC", resourceId: "g4-frac-obj4-quiz" }; } }))))
      .toEqual([`tg_admin_reference_mismatch:${TEACHER_SUPPORT_ID}`]);
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.appendix.administration.push(v.appendix.administration[0]); } }))))
      .toEqual([`tg_admin_task_duplicate:${TEACHER_SUPPORT_ID}`, `tg_admin_window_overbooked:${TEACHER_SUPPORT_ID}`]); // the duplicate also double-books its window
  });
  it("refuses missing materials (schema), a duplicate error target and an ungoverned misconception", () => {
    const p = plan();
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.preface.materials = []; } }))))
      .toEqual([`tg_schema_too_small@preface.materials:${TEACHER_SUPPORT_ID}`]);
    expect(codesOf(assemble(p, allUnits(p, { "guided-practice": (v) => { v.errors.push({ ...v.errors[0] }); } }))))
      .toEqual(["tg_error_duplicate:guided-practice"]);
    expect(codesOf(assemble(p, allUnits(p, { "guided-practice": (v) => { v.errors[0].misconceptionId = "made-up-misconception"; } }))))
      .toEqual(["tg_misconception_ungoverned:guided-practice", "tg_guided_errors_insufficient:guided-practice"]);
  });
  it("refuses closure outside the last phase, and its absence from the last phase", () => {
    const p = plan();
    const closure = { summary: "FIXTURE summary sentence here.", assignment: "FIXTURE assignment sentence.", nextDayReminder: "FIXTURE reminder sentence." };
    expect(codesOf(assemble(p, allUnits(p, { "guided-practice": (v) => { v.closure = closure; }, "quiz-part-a": (v) => { delete v.closure; } }))))
      .toEqual(["tg_closure_outside_last_phase:guided-practice", "tg_closure_missing:quiz-part-a"]);
  });
  it("refuses protected answer material anywhere in the guide, at its section (key in script)", () => {
    const p = plan();
    expect(codesOf(assemble(p, allUnits(p, { "quiz-part-a": (v) => { v.script[0].text = `FIXTURE the answer to item 2 is ${SECRET}.`; } }))))
      .toEqual(["tg_protected_material:quiz-part-a"]);
  });
  it("REFERs an unassignable cross-section contradiction (contradictory corrections for one error); never auto-repairs", () => {
    const p = plan();
    const r = assemble(p, allUnits(p, {
      "explicit-teaching": (v) => { v.errors[0].errorId = "reversal"; v.errors[0].correction = "FIXTURE the bottom number counts all the parts."; },
      "guided-practice": (v) => { v.errors[0].errorId = "reversal"; v.errors[0].correction = "FIXTURE the top number counts all the parts."; },
    }));
    expect(r).toEqual({ status: "REFER", codes: ["tg_cross_section_contradiction:reversal"] });
  });
  it("T2 permanent negatives: empty explicit models, missing D5 model, guided errors, objective set, unlisted material, self-administration", () => {
    const p = plan();
    expect(codesOf(assemble(p, allUnits(p, { "explicit-teaching": (v) => { v.demonstrations = []; } }))))
      .toEqual(["tg_explicit_demonstrations_insufficient:explicit-teaching", "tg_method_missing:explicit-teaching", "tg_explicit_model_explanation_missing:explicit-teaching"]);
    expect(codesOf(assemble(p, allUnits(p, { "explicit-teaching": (v) => { for (const d of v.demonstrations) delete d.modelExplanation; } }))))
      .toEqual(["tg_explicit_model_explanation_missing:explicit-teaching"]);
    expect(codesOf(assemble(p, allUnits(p, { "guided-practice": (v) => { v.errors = v.errors.filter((e: any) => e.misconceptionId === null); } }))))
      .toEqual(["tg_guided_errors_insufficient:guided-practice"]);
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.preface.objectives.push({ ...v.preface.objectives[0] }); } }))))
      .toEqual([`tg_objective_set_mismatch:${TEACHER_SUPPORT_ID}`]);
    expect(codesOf(assemble(p, allUnits(p, { "explicit-teaching": (v) => { v.demonstrations[0].materials = ["fraction strips"]; } }))))
      .toEqual(["tg_material_unlisted:explicit-teaching"]);
    expect(codesOf(assemble(p, allUnits(p, { [TEACHER_SUPPORT_ID]: (v) => { v.appendix.administration.push({ ...v.appendix.administration[0], taskResourceId: GUIDE }); } }))))
      .toEqual([`tg_admin_task_foreign:${TEACHER_SUPPORT_ID}`]);
  });
  it("T2 REVISE 1: a valid unit transplanted from another run with an identical plan is refused; same-run units assemble", () => {
    const p = plan();
    const units = allUnits(p);
    units[2] = unit(p, "explicit-teaching", undefined, 1, "model-run-b"); // identical plan and bytes, other execution
    expect(codesOf(assemble(p, units))).toEqual(["tg_section_foreign_execution:explicit-teaching"]);
    expect(assemble(p, allUnits(p)).status).toBe("ASSEMBLED");
    const unbound = allUnits(p); unbound[0] = { ...unbound[0], requestSha256: "" };
    expect(codesOf(assemble(p, unbound))).toEqual([`tg_section_request_unbound:${TEACHER_SUPPORT_ID}`]);
  });
  it("T2 REVISE 2: canonical delivery windows and ONE shared budget per timed window", () => {
    const p = plan();
    const task = (v: Record<string, any>, id: string) => v.appendix.administration.find((a: any) => a.taskResourceId === id);
    expect(p.tasks.map((t) => [t.taskResourceId.replace("g4-frac-obj4-", ""), t.deliveryWindow, t.windowMinutes])).toEqual([
      ["classwork", "CORE_45", 45], ["quiz", "CORE_45", 45], ["quiz-followup", "FOLLOW_UP_15", 15], ["homework", "HOMEWORK", null],
      ["retention", "DELAYED_7D", null], ["transfer", "FOLLOW_UP_15", 15], ["extension", "ENRICHMENT_OPTIONAL", null]]);
    const S = TEACHER_SUPPORT_ID;
    // swapped homework window
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-homework").deliveryWindow = "FOLLOW_UP_15"; } }))))
      .toEqual([`tg_admin_delivery_window_mismatch:${S}`]);
    // duplicate 15-minute allocations
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-quiz-followup").scheduledMinutes = 15; task(v, "g4-frac-obj4-transfer").scheduledMinutes = 15; } }))))
      .toEqual([`tg_admin_window_overbooked:${S}`]);
    // a 59-minute follow-up
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-quiz-followup").scheduledMinutes = 59; } }))))
      .toEqual([`tg_admin_window_overbooked:${S}`]);
    // missing schedule in a timed window; classroom minutes for homework; homework without advisory guidance
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-transfer").scheduledMinutes = null; } }))))
      .toEqual([`tg_admin_window_unscheduled:${S}`]);
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-homework").scheduledMinutes = 15; } }))))
      .toEqual([`tg_admin_untimed_window_scheduled:${S}`]);
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { task(v, "g4-frac-obj4-homework").advisoryDuration = null; } }))))
      .toEqual([`tg_admin_advisory_missing:${S}`]);
  });
  it("T2 REVISE 3: each method demonstrated once and verified from its picture; scripted; practised; typed interventions", () => {
    const p = plan();
    const E = "explicit-teaching", G = "guided-practice", S = TEACHER_SUPPORT_ID;
    // a duplicate method under a renamed id (both demonstrations D1)
    expect(codesOf(assemble(p, allUnits(p, { [E]: (v) => { v.demonstrations[1] = { ...v.demonstrations[0], exampleId: "d2" }; } }))))
      .toEqual([`tg_method_duplicate:${E}`, `tg_method_missing:${E}`]);
    // an intermediate number substituted for the final result (3 per group instead of 9)
    expect(codesOf(assemble(p, allUnits(p, { [E]: (v) => { v.demonstrations[1].verifiedSolution.result = "3"; } }))))
      .toEqual([`tg_method_solution_unverified:${E}`]);
    // a picture that cannot be split equally
    expect(codesOf(assemble(p, allUnits(p, { [E]: (v) => { v.demonstrations[1].picture.groups = 5; } }))))
      .toEqual([`tg_method_solution_unverified:${E}`]);
    expect(codesOf(assemble(p, allUnits(p, { [E]: (v) => { v.demonstrations[0].methodId = "D9"; } }))))
      .toEqual([`tg_method_unknown:${E}`, `tg_method_missing:${E}`]);
    expect(codesOf(assemble(p, allUnits(p, { [E]: (v) => { delete v.script[1].demonstrationRef; } }))))
      .toEqual([`tg_demonstration_unscripted:${E}`]);
    expect(codesOf(assemble(p, allUnits(p, { [G]: (v) => { v.questions = v.questions.filter((q: any) => q.methodId !== "D1"); } }))))
      .toEqual([`tg_guided_method_missing:${G}`]);
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { v.appendix.intervention[0].misconceptionId = "made-up"; } }))))
      .toEqual([`tg_intervention_misconception_ungoverned:${S}`, `tg_intervention_missing:${S}`]);
    expect(codesOf(assemble(p, allUnits(p, { [S]: (v) => { v.appendix.intervention[0].misconceptionId = null; } }))))
      .toEqual([`tg_intervention_missing:${S}`]);
  });
  it("accepts a valid one-character answer (no length proxy for correctness)", () => {
    const p = plan();
    expect(assemble(p, allUnits(p, { "explicit-teaching": (v) => { v.questions[0].acceptableResponses = ["4"]; } })).status).toBe("ASSEMBLED");
  });
});

// ------------------------------------------------------------------------------------------- dispatch (executor, $0)

type Sent = { key: string; body: string; sectionId: string | null };
async function run(override?: (sectionId: string, attempt: number) => { content: string; outputTokens?: number } | { throws: string } | null) {
  const blueprint = ar1();
  const fixture = mockProviders(blueprint, { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(),
    teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock).` });
  const sent: Sent[] = [];
  const complete = (async (req: { aiUsage?: { promptKey?: string }; messages: { content: unknown }[] }) => {
    const body = req.messages.map((m) => String(m.content)).join("\n");
    const sectionId = /SECTION CONTRACT \S+ for section (\S+) of /.exec(body)?.[1] ?? null;
    sent.push({ key: req.aiUsage?.promptKey ?? "", body, sectionId });
    if (sectionId && override) {
      const attempt = (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt;
      const replaced = override(sectionId, attempt);
      if (replaced && "throws" in replaced) throw new Error(replaced.throws);
      if (replaced && "content" in replaced) return { content: replaced.content, model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 100, outputTokens: replaced.outputTokens ?? 900, estimatedCostUSD: 0.0015, latencyMs: 1 };
    }
    return (fixture as (r: unknown) => Promise<unknown>)(req);
  }) as never;
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z",
    complete, budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { proof, sent, sections: sent.filter((s) => s.sectionId) };
}
const briefOf = (s: Sent) => JSON.parse(s.body.slice(s.body.lastIndexOf("INPUT: ") + 7)) as { attempt: number; previousValidationCodes: string[] };
const errors = (proof: Awaited<ReturnType<typeof run>>["proof"]) => proof.result.events.filter((e) => e.error).map((e) => `${e.role}#${e.attempt}:${e.error}`);

describe("C2b section dispatch through the executor ($0)", () => {
  it("one call per section; the guide is assembled, rendered and validated with no failure", async () => {
    const { proof, sections } = await run();
    expect(sections.map((s) => s.sectionId)).toEqual([TEACHER_SUPPORT_ID, ...PHASES]);
    expect(errors(proof)).toEqual([]);
    expect(proof.result.artifacts.some((a) => a.id === GUIDE)).toBe(true);
  });
  it("one failed section is retried alone with its exact codes; the five successes are reused byte-identically", async () => {
    const { proof, sections } = await run((sid, attempt) => (sid === "guided-practice" && attempt === 1 ? { content: "{\"sectionId\":\"guided-practice\"" } : null));
    expect(errors(proof)).toEqual([`PROJECT_PRACTICAL_DESIGNER#1:tg_section_not_json:${GUIDE}#guided-practice`]);
    const retried = sections.filter((s) => briefOf(s).attempt === 2);
    expect(retried.map((s) => s.sectionId)).toEqual(["guided-practice"]);
    expect(briefOf(retried[0]).previousValidationCodes).toEqual(["tg_section_not_json"].map((c) => `${c}:${GUIDE}#guided-practice`));
    expect(sections).toHaveLength(7);
    expect(proof.result.artifacts.some((a) => a.id === GUIDE)).toBe(true);
  });
  it("a second failure of the same section stops: FAILED, no third dispatch", async () => {
    const { proof, sections } = await run((sid) => (sid === "explicit-teaching" ? { content: "not json" } : null));
    expect(sections.filter((s) => s.sectionId === "explicit-teaching")).toHaveLength(2);
    expect(proof.result.status).toBe("FAILED");
  });
  it("a section that used the whole output budget is refused as possibly truncated, never silently accepted", async () => {
    const { proof } = await run((sid, attempt) => (sid === "quiz-part-a" && attempt === 1 ? { content: "{}", outputTokens: 8000 } : null));
    expect(errors(proof)).toEqual([`PROJECT_PRACTICAL_DESIGNER#1:response_truncated_at_output_limit:${GUIDE}#quiz-part-a`]);
  });
});

describe("C2 contract: CoS C7 package-wide answer rule", () => {
  it("every assessment contract forbids an answer in any keyed item's learner text, package-wide", () => {
    const b = ar1();
    for (const r of b.resources.filter((x) => ["QUIZ", "RETENTION", "TRANSFER"].includes(x.kind)))
      expect(authoringContract(b, r, rules()).text, r.id).toContain("learner-visible text of ANY keyed item in the package");
  });
});

describe("C2 contract: T2 C5 v1.0 scoped completeness replaces the interim A3 text", () => {
  it("every AR1 authored resource gets its own C5 v1.0 deterministic rules; no interim text remains", () => {
    const b = ar1();
    for (const r of b.resources.filter((x) => !["LESSON", "TEACHER_GUIDE"].includes(x.kind))) {
      const text = authoringContract(b, r, rules()).text;
      expect(text, r.id).toContain("COMPLETENESS (t2-c5/1.0");
      expect(text, r.id).toContain(rules()!.rules.completeness!.resources[r.id]);
      expect(text, r.id).not.toContain("interim");
    }
  });
  it("another unit falls back to the general text (C5 v1.0 is scoped to the frozen AR1 order only)", () => {
    const b = { ...ar1(), unitId: "some-other-unit" };
    const quiz = b.resources.find((x) => x.id === "g4-frac-obj4-quiz")!;
    expect(authoringContract(b, quiz, null).text).toContain("COMPLETENESS (general, owner directive A3)");
  });
});

describe("C2b x CoS reference guide (anti-drift)", () => {
  it("the hand-authored AR1 reference guide, split into its six units, assembles through the real plan unchanged", () => {
    const p = plan();
    const g = ar1ReferenceTeacherGuide(p.planDigest, LESSON_PIN);
    const raw = (sectionId: string, value: unknown): RetainedUnit => {
      const bytes = JSON.stringify(value);
      return { sectionId, attempt: 1, inputDigest: sectionInputDigest(p, sectionId), retainedBytes: bytes, outputDigest: bytesDigest(bytes),
        promptKey: "factory.v2.teacher_guide_section", promptVersion: "1.0.0", promptHash: "f".repeat(64), executionId: RUN, requestSha256: "e".repeat(64) };
    };
    const units = [raw(TEACHER_SUPPORT_ID, { sectionId: TEACHER_SUPPORT_ID, planDigest: p.planDigest, lessonPin: LESSON_PIN, preface: g.preface, appendix: g.appendix }),
      ...g.phases.map((ph: { sectionId: string }) => raw(ph.sectionId, ph))];
    const r = assemble(p, units);
    expect(codesOf(r)).toEqual([]);
    if (r.status !== "ASSEMBLED") return;
    expect(r.guide.totalMinutes).toBe(45);
    expect(r.guide.phases).toEqual(g.phases);
    expect(r.guide.preface).toEqual(g.preface);
    expect(r.guide.appendix).toEqual(g.appendix);
    expect(() => parseResourceDraft({ id: GUIDE, version: "1.0.0", payload: renderTeacherGuideDocument(r.guide, "Teacher guide") })).not.toThrow();
  });
});
