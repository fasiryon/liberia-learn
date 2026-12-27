/**
 * Runs in Node only (Vite SSR loader). MOCKED COMPONENT DEMONSTRATION for the owner's ILC visual acceptance example
 * (2026-11-19 directive D), on the OWNER-APPROVED canonical AU-3 r2 materials (fail closed on identity or a second
 * candidate). It is NOT an accepted or integrated learning journey:
 *   - content: the curriculum drafter's DRAFT r2 (REVISE pending re-review), read from outside the repository;
 *   - the governed factory currently REFUSES this candidate (its gate results are computed here and shown in the banner),
 *     so the lesson is rendered DIRECTLY by the product projection (toLessonExperience) and LessonPlayerV2, not from a
 *     factory artifact;
 *   - assessment items are sealed by the existing test fixture builder against the governed blueprint (with the PROPOSED
 *     retention-7d: 3 revision, temp only) and projected by the assessment system's own projectItemForLearner, checked by
 *     assertLearnerSafe. Teacher keys travel in a separate, explicitly teacher-only model.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { toLessonExperience } from "@/lib/curriculum/v2/compat";
import { ageBandForGrade } from "@/lib/curriculum/v2/authoringContext";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import { validateCandidateAgainstContext } from "@/lib/curriculum/v2/validate";
import { evaluateV4Standard } from "@/lib/curriculum/v4/standard";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { assertLearnerSafe, projectItemForLearner, protectedStrings } from "@/lib/assessment/v2/projection";
import type { AssessmentItemV2, ProtectedScoringSpec } from "@/lib/assessment/v2/types";
import { enabledToolIds, sceneTools } from "@/lib/learner-experience/tools";
import { validateLessonExperience } from "@/lib/learner-experience/sceneContract";
import { getEnabledToolkitCategories } from "@/components/toolkit/ToolkitProvider";
import { stripFormativeKeys } from "@/lib/learner-experience/keylessFormative";
import { answerStatements, findAnswerLeaks, findAnswerMarkerLeaks } from "@/lib/content-factory/v2/answerSeparation";
import { fixtureRoleDrafts, type Authored } from "@/__tests__/fixtures/factory/contractCompletePackage";
import { loadCanonicalMaterials } from "@/__tests__/fixtures/factory/g4FractionsCanonical";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order.json";

export async function buildIlcModels(r2Dir: string | undefined) {
  if (!r2Dir) throw new Error("G4_FRACTIONS_R2_DIR is required (artifacts/authoring-drafts/g4-math-pilot-input-r2)");
  const files = loadCanonicalMaterials(r2Dir);
  const byRole = Object.fromEntries(files.map((m) => [m.role, JSON.parse(m.bytes)[m.field]]));
  const authored = byRole.AUTHORED_ITEMS as Record<string, (Authored & { diagram?: string })[]>;
  const documents = byRole.TEACHER_DOCUMENTS as Record<string, { title: string; sections: { heading: string; text: string }[] }>;

  // Governed context + blueprint; the PROPOSED retention revision is applied to a copy of the order bytes only.
  const order = JSON.parse(readFileSync(ORDER, "utf8"));
  order.evidence.find((e: { id: string }) => e.id === "g4-frac-obj4-retention-7d").items = 3;
  const { blueprint, context } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(order) });

  // The lesson: parsed by the product parser; the factory's own gates are evaluated and reported, not bypassed.
  const candidate = parseCandidateLessonV2(JSON.stringify(byRole.LESSON_CANDIDATE));
  const validation = validateCandidateAgainstContext(candidate, context);
  const standard = evaluateV4Standard(candidate, context);
  const gate = { contractVersion: candidate.contractVersion, factory: candidate.contractVersion === "candidate-lesson-v2/1.1.0" ? "SEE_ERRORS" : "REFUSED: candidate_contract_not_v4",
    validateErrors: [...new Set(validation.errors.map((e) => e.replace(/:[^:]*$/, "")))], v4Blocking: [...new Set(standard.problems.filter((p) => p.severity !== "ADVISORY").map((p) => p.code))] };

  const base = toLessonExperience({
    identity: { lessonId: "g4-frac-obj4-demo", version: "0.0.0", title: candidate.title, grade: 4, subject: "MATH", unitId: "g4-fractions-obj4-demo" },
    ageBand: ageBandForGrade(4), scenes: candidate.scenes, labLinks: [],
    assessmentHandoffs: candidate.assessmentRequests.map((r) => ({ requestId: r.id, player: "ASSESSMENT_PLAYER_V2" as const, scoring: "SERVER_AUTHORITY" as const, objectiveIds: r.objectiveIds,
      interaction: r.interaction, evidenceType: r.evidenceType, difficulty: r.difficulty, misconceptionIds: r.misconceptionIds,
      tools: { allowed: r.tools.requested.filter((t) => !r.tools.prohibited.includes(t)), prohibited: r.tools.prohibited }, offline: r.offline, governedItems: [] })),
    objectives: context.objectives.map((o) => ({ id: o.id, statement: o.statement, conceptIds: [...o.conceptIds], standardCodes: [], skillIds: [] })),
    authoring: { releaseId: null, releaseIdentity: null },
  });
  // Atlas F1: the learner page plays the keyless projection (as the student runtime does): no correctIndex or feedback pre-response.
  const experience = { ...stripFormativeKeys(base), authority: { ...base.authority, candidateContentIds: [],
    note: "MOCKED COMPONENT DEMONSTRATION. Canonical AU-3 r2 DRAFT (REVISE); refused by the governed factory; not an integrated learning journey; nothing is saved, scored or released." } };
  let experienceContract = "VALID";
  try { validateLessonExperience(experience); } catch (e) { experienceContract = `INVALID: ${(e as Error).message}`; }
  const enabled = enabledToolIds(getEnabledToolkitCategories());
  const toolsByScene = Object.fromEntries(experience.scenes.map((s) => [s.id, sceneTools(s, enabled)]));

  // Assessments: sealed by the existing fixture builder, projected and leak-checked by the assessment system.
  const svg = (rel?: string) => { if (!rel) return null; try { return readFileSync(path.join(r2Dir, rel), "utf8"); } catch { return null; } };
  const keyedAnswers: { itemId: string; statements: string[] }[] = [];
  const assessments = fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", { authored }).map((draft) => {
    const p = draft.payload as unknown as { items: AssessmentItemV2[]; specs: ProtectedScoringSpec[] };
    const resource = blueprint.resources.find((r) => r.id === draft.id)!;
    const independent = resource.kind !== "CLASSWORK";
    const tasks = blueprint.assessmentPlan.filter((t) => t.resourceId === draft.id);
    const diagramFor = (itemId: string) => { const t = tasks.find((x) => x.itemIds.includes(itemId)); return t ? svg(authored[t.id]?.[t.itemIds.indexOf(itemId)]?.diagram) : null; };
    const learner = p.items.map((item) => ({ ...projectItemForLearner(item, { attemptId: "demo-attempt", points: p.specs.find((s) => s.itemId === item.itemId)!.maxPoints, independent }), diagramSvg: diagramFor(item.itemId) }));
    assertLearnerSafe(learner.map(({ diagramSvg: _d, ...l }) => l), protectedStrings(p.items, p.specs));
    if (independent) for (const s of p.specs) { const item = p.items.find((i) => i.itemId === s.itemId)!;
      keyedAnswers.push({ itemId: s.itemId, statements: answerStatements({ key: s.key as { kind: string; correctOptionId?: string }, options: item.stimulus.options, explanation: s.explanation, modelAnswer: s.modelAnswer }) }); }
    return { id: draft.id, kind: resource.kind, independent, learner, teacher: p.specs.map((s) => ({ itemId: s.itemId, key: s.key, explanation: s.explanation, modelAnswer: s.modelAnswer ?? null })) };
  });
  // Paper: the learner sheets only (r3 separates STUDENT_SHEETS.md from TEACHER_ANSWER_SHEET.md; r2 had PRINTABLE.md).
  const paper = ["paper/STUDENT_SHEETS.md", "paper/PRINTABLE.md"].map((f) => { try { return readFileSync(path.join(r2Dir, f), "utf8"); } catch { return null; } }).find((t) => t !== null) ?? "(no learner paper sheet)";
  // Every teacher-only statement the learner surfaces must never carry (checked by capture.mjs on JSON, source, print, cache).
  const norm = (t: string) => t.replace(/\s+/g, " ").trim();
  const formativeFeedback = candidate.scenes.flatMap((s) => s.interaction.kind === "SINGLE_CHOICE" ? s.interaction.items.flatMap((item) => item.options.map((o) => ({ sceneId: s.id, itemId: item.id, optionId: o.id, text: o.feedback }))) : []);
  const secrets = [...new Set([
    ...assessments.flatMap((a) => a.teacher.flatMap((t) => [t.explanation, t.modelAnswer ?? "", ...(t.key && typeof t.key === "object" && "rubric" in t.key ? (t.key as unknown as { rubric: { criteria: { levels: { descriptor: string }[] }[] } }).rubric.criteria.flatMap((c) => c.levels.map((l) => l.descriptor)) : [])])),
    ...candidate.scenes.map((s) => s.expectedObservation ?? ""),
    // Atlas F1: formative option feedback is post-response only, so it is a secret for every pre-response surface.
    ...formativeFeedback.map((f) => f.text),
    ...Object.values(documents).flatMap((d) => d.sections.filter((x) => /answer|key|rubric|mark/i.test(x.heading)).map((x) => x.text)),
  ].flatMap((t) => norm(t).split(/(?<=[.!?])\s+/)).filter((t) => t.length >= 24))];
  return {
    learner: {
      label: "MOCKED COMPONENT DEMONSTRATION · canonical AU-3 r3 (academic content accepted; V4 contract correction pending) · refused by the governed factory · not an integrated learning journey",
      provenance: { materials: files.map(({ bytes: _b, ...m }) => m), gate, experienceContract,
        lessonAnswerLeaks: [...findAnswerLeaks(candidate, keyedAnswers), ...findAnswerMarkerLeaks(candidate)].length },
      experience, toolsByScene, assessments: assessments.map(({ teacher: _t, ...a }) => a), paper,
    },
    teacher: { assessments: assessments.map((a) => ({ id: a.id, teacher: a.teacher })), teacherDocuments: documents, formativeFeedback, expectedObservations: candidate.scenes.filter((s) => !!s.expectedObservation).map((s) => ({ sceneId: s.id, text: s.expectedObservation! })), secrets },
  };
}
