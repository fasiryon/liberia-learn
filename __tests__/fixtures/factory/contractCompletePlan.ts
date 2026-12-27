/**
 * TEST-ONLY. Turns a base blueprint into a Package Contract v2 complete PLAN (A1-A11 resources and tasks) so the
 * factory's transport mechanics can be tested on a plan the pre-check accepts. It authors no content and is never used
 * by lib/app code. Step 3's shared builder replaces it as the real source of complete plans.
 */
import { sealBlueprint, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";

type Resource = UnitBlueprint["resources"][number];
type Task = UnitBlueprint["assessmentPlan"][number];

export function contractCompletePlan(base: UnitBlueprint): UnitBlueprint {
  const { contentHash: _hash, ...body } = base;
  const objectiveIds = base.objectives.filter((o) => o.scope === "REQUIRED").map((o) => o.id);
  const prefix = base.unitId;
  const resources: Resource[] = [...base.resources];
  const ensure = (kind: Resource["kind"], role: Resource["role"], audience: Resource["audience"]): string => {
    const existing = resources.find((r) => r.kind === kind);
    if (existing) return existing.id;
    const id = `${prefix}-${kind.toLowerCase().replace(/_/g, "-")}`;
    resources.push({ id, kind, role, objectiveIds, dependsOn: [], audience });
    return id;
  };
  const classwork = ensure("CLASSWORK", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY"), quiz = ensure("QUIZ", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY"),
    homework = ensure("HOMEWORK", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY"), retention = ensure("RETENTION", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY"),
    transfer = ensure("TRANSFER", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY"), extension = ensure("EXTENSION", "ASSESSMENT_DESIGNER", "REVIEWER_ONLY");
  ensure("TEACHER_GUIDE", "PROJECT_PRACTICAL_DESIGNER", "REVIEWER_ONLY"); ensure("ANSWER_KEY", "PROJECT_PRACTICAL_DESIGNER", "REVIEWER_ONLY");
  ensure("RUBRIC", "PROJECT_PRACTICAL_DESIGNER", "REVIEWER_ONLY");
  const items = (resourceId: string, name: string, n: number) => Array.from({ length: n }, (_, i) => `${resourceId}-${name}-item-${i + 1}`);
  const task = (resourceId: string, name: string, over: Partial<Task>, n = 1): Task => ({ id: `${resourceId}-${name}`, resourceId, itemIds: items(resourceId, name, n),
    kind: "SHORT_CONSTRUCTED_RESPONSE", objectiveIds, scaffold: "NONE", timing: "END_OF_LESSON", context: "REHEARSED", scoring: "KEYED",
    source: "EXCELLENCE_PLAN", ref: `fixture:${name}`, ...over });
  const tasks: Task[] = [
    // Item counts meet every v2 profile's minimums (distinct ids; selected response well under every ceiling).
    task(classwork, "independent", { timing: "IN_LESSON" }, 5),
    task(quiz, "selected", { kind: "SELECTED_RESPONSE" }, 3),
    task(quiz, "produced", {}, 3),
    task(homework, "produced", {}, 3),
    task(homework, "reasoning", { kind: "EXTENDED_REASONING", scoring: "ANALYTIC_RUBRIC" }),
    // One retention item per objective (an item counts for one objective only).
    ...objectiveIds.map((objectiveId, i) => task(retention, `delayed-${i + 1}`, { kind: "DELAYED_RETRIEVAL", timing: "DELAYED", delayDays: 7, objectiveIds: [objectiveId] })),
    task(transfer, "new-context", { kind: "TRANSFER_TASK", context: "NEW", scoring: "ANALYTIC_RUBRIC" }),
    task(extension, "optional", { kind: "EXTENSION", optional: true, scoring: "NOT_SCORED" }),
  ].filter((t) => !base.assessmentPlan.some((existing) => existing.id === t.id));
  // Context tags (step 3c): A1-A4 tasks share familiar contexts; the transfer task uses one no A1-A4 task uses.
  const kindOf = (t: Task) => resources.find((r) => r.id === t.resourceId)!.kind;
  const TAGS: Partial<Record<Resource["kind"], string[]>> = { LESSON: ["classroom-supplies"], CLASSWORK: ["classroom-supplies"], QUIZ: ["classroom-supplies", "market-stall"],
    HOMEWORK: ["home-errands"], TRANSFER: ["farm-planting"] };
  const tagged = (t: Task): Task => TAGS[kindOf(t)] ? { ...t, contextTags: TAGS[kindOf(t)] } : t;
  return sealBlueprint({ ...body, resources, sequence: resources.map((r) => base.sequence.find((s) => s.resourceId === r.id) ?? { resourceId: r.id, dependsOn: [], objectiveIds, scaffold: "NONE" as const }),
    assessmentPlan: [...base.assessmentPlan, ...tasks].map(tagged) });
}
