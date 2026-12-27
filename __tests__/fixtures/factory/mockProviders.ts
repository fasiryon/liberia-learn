/**
 * TEST-ONLY mock providers for the Package Contract v2 keyless proof (work order step 4). A single `complete` that
 * answers every gated paid-path request from fixtures, dispatching on the request's registered prompt key:
 *   factory.v2.<role>@1.1.0          -> ONE resource (named by the contract), unsealed as a model must author it (M1 C2)
 *   factory.v2.<role>@1.0.0          -> that role's fixture drafts ({"resources": [...]}) (history)
 *   curriculum_v2_lesson             -> the committed keyless G4 lesson candidate
 *   factory.v2.answer-key-solver     -> answers from the fixture solver's own table, read from the learner projection
 *   factory.v2.rubric-reviewer       -> PASS on every section 5.1 check
 *   factory-p2b-review (route)       -> an APPROVE review citing an artifact hash taken from the review input
 * No network, no key, no spend. Never imported by lib/app code.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { AI_REVIEW_DIMENSIONS } from "@/lib/curriculum/review/aiEvidenceValidator";
import type { FactoryRole, UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { RUBRIC_REVIEW_CHECKS, type RubricReviewInput, type RubricVerdict } from "@/lib/content-factory/v2/packageCheck";
import { AUTHORING_PROMPT_VERSION, type ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import { SEALED_FIELDS } from "@/lib/content-factory/v2/seal";
import type { TeacherGuidePlan } from "@/lib/content-factory/v2/teacherGuide";
import { fixtureTeacherGuideSection } from "./teacherGuideSections";
import type { ResourceDraft } from "@/lib/content-factory/v2/types";
import { fixtureLessonCandidateJson, fixtureRoleDrafts, fixtureRubricReview, fixtureSolverAnswer, type FixtureOptions } from "./contractCompletePackage";

/** What a model can author: the draft without the integrity fields the factory's seal step computes (seal.ts). */
export function unsealDraft(draft: ResourceDraft): unknown {
  const d = structuredClone(draft) as unknown as { payload: Record<string, any> };
  const p = d.payload;
  const drop = (o: Record<string, unknown> | undefined, fields: readonly string[]) => { if (o) for (const f of fields) delete o[f]; };
  if (p.kind === "ASSESSMENT") {
    drop(p.definition, SEALED_FIELDS.assessmentDefinition);
    for (const item of p.items) drop(item, SEALED_FIELDS.assessmentItem);
    drop(p.form, SEALED_FIELDS.assessmentForm);
    drop(p.form?.definition, SEALED_FIELDS.assessmentFormDefinitionPin);
    for (const ref of p.form?.items ?? []) drop(ref, SEALED_FIELDS.assessmentFormItemPin);
  } else if (p.kind === "ACTIVITY") drop(p.definition, SEALED_FIELDS.activity);
  return d;
}

const text = (messages: readonly { content: unknown }[]) => messages.map((m) => String(m.content)).join("\n");
const jsonAfter = (haystack: string, marker: string) => JSON.parse(haystack.slice(haystack.lastIndexOf(marker) + marker.length));

export function mockProviders(plan: UnitBlueprint, options: FixtureOptions = {}): ModelComplete & { calls: string[] } {
  const calls: string[] = [];
  const complete = (async (request) => {
    const usage = request.aiUsage ?? ({} as NonNullable<typeof request.aiUsage>);
    const body = text(request.messages as { content: unknown }[]);
    let content: string;
    if (usage.requestType === "curriculum_v2_lesson") { calls.push("LESSON_AUTHOR"); content = fixtureLessonCandidateJson(options); }
    else if (usage.promptKey === "factory.v2.answer-key-solver") {
      calls.push(`SOLVER:${request.provider}`);
      const projection = jsonAfter(body, "Items: ") as { items: { itemId: string; itemVersion: string; prompt: string }[] };
      content = JSON.stringify({ responses: projection.items.flatMap((item) => { const response = fixtureSolverAnswer(item.prompt, options); return response ? [{ itemId: item.itemId, itemVersion: item.itemVersion, response }] : []; }) });
    } else if (usage.promptKey === "factory.v2.rubric-reviewer") {
      calls.push(`RUBRIC_REVIEWER:${request.provider}`);
      const reviewInput = jsonAfter(body, "Input: ") as RubricReviewInput;
      content = JSON.stringify(fixtureRubricReview(reviewInput, Object.fromEntries(RUBRIC_REVIEW_CHECKS.map((c) => [c, "PASS"])) as RubricVerdict));
    } else if (usage.route === "factory-p2b-review") {
      calls.push(`P2B:${usage.promptKey}`);
      const input = jsonAfter(body, "Input: ") as { evidence: { id: string }[] };
      const cite = [input.evidence[0].id];
      content = JSON.stringify({ recommendation: "APPROVE", confidence: 90, rationale: "Fixture review: the package is complete and internally consistent.",
        dimensions: Object.fromEntries(AI_REVIEW_DIMENSIONS.map((d) => [d, { status: "PASS", severity: "none", rationale: "Fixture review of this dimension.", evidenceRefs: cite }])) });
    } else if (usage.promptKey === "factory.v2.teacher_guide_section") {
      // M1 C2b: one teacher-guide section per request, built from the canonical plan in the brief (FIXTURE text).
      const brief = jsonAfter(body, "INPUT: ") as { plan: TeacherGuidePlan; section: { sectionId: string } };
      calls.push(`SECTION:${brief.section.sectionId}`);
      content = JSON.stringify(fixtureTeacherGuideSection(brief.plan, brief.section.sectionId));
    } else if (usage.promptKey?.startsWith("factory.v2.") && usage.promptVersion === AUTHORING_PROMPT_VERSION) {
      // M1 C2: one request per resource; answer as a real model must: that one resource, UNSEALED (the factory seals).
      const role = usage.promptKey.slice("factory.v2.".length).toUpperCase() as FactoryRole;
      const resourceId = /CONTRACT \S+ for resource (\S+) \(/.exec(body)?.[1];
      const brief = jsonAfter(body, "INPUT: ") as { attempt: number };
      calls.push(`RESOURCE:${role}:${resourceId}`);
      const draft = fixtureRoleDrafts(plan, role, options, brief.attempt).find((d) => d.id === resourceId);
      if (!draft) throw new Error(`mock_provider_unplanned_resource:${resourceId}`);
      content = JSON.stringify({ resources: [unsealDraft(draft)] });
    } else if (usage.promptKey?.startsWith("factory.v2.")) {
      const role = usage.promptKey.slice("factory.v2.".length).toUpperCase() as FactoryRole;
      calls.push(`ROLE:${role}`);
      content = JSON.stringify({ resources: fixtureRoleDrafts(plan, role, options) });
    } else throw new Error(`mock_provider_unknown_request:${usage.promptKey ?? usage.route}`);
    return { content, model: PINNED_MODELS[request.provider as keyof typeof PINNED_MODELS].model, tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0.0001, latencyMs: 1 };
  }) as ModelComplete & { calls: string[] };
  complete.calls = calls;
  return complete;
}
