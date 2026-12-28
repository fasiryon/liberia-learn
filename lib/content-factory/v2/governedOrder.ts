/**
 * Governed factory order → sealed Package Contract v2 blueprint (owner 2026-11-18: G4 Fractions pilot; CoS routing).
 *
 * This is the "shared builder" the test-only contractCompletePlan fixture says replaces it: it turns an explicit,
 * reviewable objective-to-evidence ORDER (curriculum/factory-orders/<id>/order.json) into a blueprint, and resolves every
 * governed fact from the existing AuthoringContext instead of the order:
 *   - objective statements, source pointers and pins come from the structured MOE authority + the ontology release;
 *   - prerequisites come from the release's prerequisite edges;
 *   - misconceptions come from the release's registered misconception policy (answer-isolated projection).
 * The order may only plan evidence (resources, tasks, timing, scoring, contexts) and map governed misconceptions to
 * resources. It cannot add an objective, a prerequisite or a misconception. It adds no generator: the result is fed to
 * the existing runModelFactory with the same governed context.
 */
import { createHash } from "node:crypto";
import { moeStructuredFile } from "@/lib/curriculum/moeStructuredFile";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { TASK_TIMINGS } from "./blueprint";
import { ORDER_V10, ORDER_V11, deliveryWindowsSchema, detectionProbeSchema, markingAuthoritySchema, safetyControlSchema, watchForSchema, orderV11Problems, SAFETY_ENFORCERS } from "./orderV11";
import { sealBlueprint, UNIT_BLUEPRINT_V4_VERSION, type UnitBlueprint } from "./blueprint";
import { V4_INSTRUCTION_STANDARD } from "@/lib/learner-experience/teaching/instruction";
import { buildAuthoringContext, loadStructuredSource, type AuthoringContext } from "@/lib/curriculum/v2/authoringContext";
import { GRADE4_MATH_ONTOLOGY_RELEASE, deterministicReleaseIdentity, type CurriculumOntologyRelease } from "@/lib/learning-authority/governedGrade4Math";
import { GRADE4_MATH_TEMPLATE_CELL } from "@/lib/learning-authority/cells/grade4Math";
import type { TemplateCell } from "@/lib/learning-authority/templateCell";

const text = z.string().trim().min(1);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const evidenceSchema = z.strictObject({
  id, resourceId: id, items: z.number().int().nonnegative(),
  kind: z.enum(["SELECTED_RESPONSE", "SHORT_CONSTRUCTED_RESPONSE", "EXTENDED_REASONING", "ORIGINAL_WRITING", "PERFORMANCE_TASK", "PREREQUISITE_DIAGNOSTIC", "DELAYED_RETRIEVAL", "TRANSFER_TASK", "EXTENSION"]),
  scaffold: z.enum(["FULL", "PARTIAL", "MINIMAL", "NONE"]), timing: z.enum(TASK_TIMINGS), delayDays: z.number().int().positive().optional(),
  context: z.enum(["REHEARSED", "NEW"]), scoring: z.enum(["KEYED", "ANALYTIC_RUBRIC", "NOT_SCORED"]), optional: z.boolean().optional(),
  contextTags: z.array(z.string()).optional(), distinctions: z.array(text).min(1), evidence: text,
  misconceptionDetection: z.strictObject({ representation: text, items: z.number().int().positive() }).optional(),
  // 1.1.0 (orderV11.ts): refused on a 1.0.0 order by orderV11Problems.
  deliveryWindow: z.string().regex(/^[A-Z][A-Z0-9_]*$/).nullable().optional(), measuredEvidence: z.literal(false).optional(), note: text.optional(),
  requiresProducedReversalProbe: z.boolean().optional(),
});
export const governedOrderSchema = z.strictObject({
  schemaVersion: z.enum([ORDER_V10, ORDER_V11]), orderId: id, status: z.literal("SPEC_ONLY"),
  labels: z.strictObject({ demoOnly: z.literal(true), humanApproved: z.literal(false), approved: z.literal(false), published: z.literal(false) }),
  authority: z.strictObject({ grade: z.number().int(), subject: text, objectiveIds: z.array(id).min(1), releaseId: id, note: text.optional() }),
  unit: z.strictObject({ unitId: id, title: text }),
  decisions: z.record(z.string(), text),
  distinctions: z.record(z.string(), text),
  resources: z.array(z.strictObject({ id, kind: text, role: text, dependsOn: z.array(id), audience: z.enum(["LEARNER", "TEACHER", "REVIEWER_ONLY"]) })).min(1),
  sequence: z.array(z.strictObject({ resourceId: id, dependsOn: z.array(id), scaffold: z.enum(["FULL", "PARTIAL", "MINIMAL", "NONE"]),
    window: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional(), dueRule: text.optional() })).min(1),
  evidence: z.array(evidenceSchema).min(1),
  misconceptions: z.record(z.string(), z.strictObject({ instructionResourceId: id, assessmentResourceId: id, responsePattern: text,
    minimumDistinctDetections: z.number().int().min(2), resolutionRule: text, detectionProbes: z.array(detectionProbeSchema).min(1).optional() })),
  requirements: z.strictObject({
    mode: z.enum(["TRADITIONAL_45", "BLOCK_90"]), durationMinutes: z.number().int().positive(),
    phases: z.array(z.strictObject({ phase: id, minutes: z.number().int().positive(), what: text })).min(1),
    assessments: z.array(z.strictObject({ id, resourceId: id, items: z.number().int().positive(), keyRequired: z.boolean(), rubricRequired: z.boolean(),
      onlineScoring: z.boolean(), teacherObservationOnly: z.boolean(), secondMarkerRequired: z.boolean(), markingAuthority: markingAuthoritySchema.optional() })).min(1),
    answerValidation: z.strictObject({ keyedItemsMin: z.number().int().positive(), solverFamilyMustDifferFromAuthor: z.literal(true) }),
    safety: z.array(z.union([text, safetyControlSchema])), integrationRequirements: z.record(z.string(), text),
    deliveryWindows: deliveryWindowsSchema.optional(),
  }),
  support: z.strictObject({ differentiation: z.array(text).min(1), accessibility: z.array(text).min(1),
    offline: z.strictObject({ mode: z.literal("TEXT_PAPER_CAPTURE_ONLY"), requirements: z.array(text).min(1), maxBytes: z.number().int().positive() }),
    contexts: text.optional(), teacherGuideMustInclude: z.array(text).min(1).optional(), watchFor: z.array(watchForSchema).optional() }),
  classroomFeasibility: z.record(z.string(), z.union([text, z.number()])),
});
export type GovernedOrder = z.infer<typeof governedOrderSchema>;

/** Governed releases an order may bind to (release + its template cell). G9 joins when its release is accepted. */
const GOVERNED_RELEASES: Readonly<Record<string, { release: CurriculumOntologyRelease; cell: TemplateCell; sourceRef: string }>> = Object.freeze({
  [GRADE4_MATH_ONTOLOGY_RELEASE.id]: { release: GRADE4_MATH_ONTOLOGY_RELEASE, cell: GRADE4_MATH_TEMPLATE_CELL, sourceRef: "lib/learning-authority/governedGrade4Math.ts" },
});

/**
 * Binding-scoped identity of a template cell (owner 2026-11-20, decision 4): exactly the fields that carry the authority
 * chain release -> cell -> objective -> concept (cell id/version/grade/subject/releaseId/authority, each unit's id and MOE
 * topic, each objective's MOE id and concept ids, every concept link). Lesson payloads are excluded: they are not part of
 * the binding. Any change to a mapping changes the identity. This is a technical pin, NOT a review: the cell's own
 * authority.liberiaLearnReviewState is carried in the identity and reported, never upgraded here.
 */
export function templateCellBindingIdentity(cell: TemplateCell): string {
  const sorted = <T,>(xs: readonly T[], key: (x: T) => string) => [...xs].sort((a, b) => key(a).localeCompare(key(b)));
  const body = {
    id: cell.id, version: cell.version, grade: cell.grade, subject: cell.subject, releaseId: cell.releaseId, authority: cell.authority,
    units: sorted(cell.units, u => u.id).map(u => ({ id: u.id, moeTopicKey: u.moeTopicKey,
      objectives: sorted(u.objectives, o => o.moeItemId).map(o => ({ moeItemId: o.moeItemId, conceptIds: [...o.conceptIds].sort() })) })),
    conceptLinks: sorted(cell.conceptLinks, l => `${l.conceptId}|${l.basis}|${[...l.moeObjectiveIds].sort().join(",")}`)
      .map(l => ({ conceptId: l.conceptId, basis: l.basis, moeObjectiveIds: [...l.moeObjectiveIds].sort() })),
  };
  return createHash("sha256").update(`template-cell-binding/1\n${JSON.stringify(body)}`).digest("hex");
}

/** The template cell governing a release here, or null. */
export function governedTemplateCell(releaseId: string): TemplateCell | null {
  return Object.hasOwn(GOVERNED_RELEASES, releaseId) ? GOVERNED_RELEASES[releaseId].cell : null;
}

/** The deterministic identity of a release an order may bind to, or null when the release is not governed here. */
export function governedReleaseIdentity(releaseId: string): string | null {
  const bound = Object.hasOwn(GOVERNED_RELEASES, releaseId) ? GOVERNED_RELEASES[releaseId] : undefined;
  return bound ? deterministicReleaseIdentity(bound.release) : null;
}

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
export class GovernedOrderError extends Error { constructor(code: string) { super(`governed_order_invalid:${code}`); this.name = "GovernedOrderError"; } }

export type MisconceptionDetectionReport = Readonly<{ signalId: string; scope: "LESSON" | "PREREQUISITE"; detectionTasks: readonly string[];
  representations: readonly string[]; detectionItems: number; minimumDistinctDetections: number }>;

export type GovernedOrderBuild = Readonly<{ blueprint: UnitBlueprint; context: AuthoringContext; orderPin: UnitBlueprint["sources"][number];
  misconceptionDetection: readonly MisconceptionDetectionReport[] }>;

/** orderBytes, when given, must be the bytes at orderPath under review (tests pass modified copies to prove refusals). */
export function buildGovernedOrder(input: { orderPath: string; repositoryCommit: string; cwd?: string; orderBytes?: string }): GovernedOrderBuild {
  const cwd = input.cwd ?? process.cwd();
  const orderBytes = input.orderBytes ?? readFileSync(path.join(cwd, input.orderPath), "utf8");
  const order = governedOrderSchema.parse(JSON.parse(orderBytes));
  const bound = Object.hasOwn(GOVERNED_RELEASES, order.authority.releaseId) ? GOVERNED_RELEASES[order.authority.releaseId] : undefined;
  if (!bound) throw new GovernedOrderError(`release_not_governed:${order.authority.releaseId}`);

  // Every governed fact comes from here; buildAuthoringContext refuses unknown, cross-grade or non-objective ids.
  const source = loadStructuredSource();
  const context = buildAuthoringContext({ objectiveIds: order.authority.objectiveIds, grade: order.authority.grade, subject: order.authority.subject,
    source, cell: bound.cell, release: bound.release });
  if (context.prerequisiteConceptIds.length) throw new GovernedOrderError("prerequisite_diagnostics_not_supported_by_order_v1");
  const v11Problems = orderV11Problems(order, context.governedMisconceptions.map((m) => m.signalId));
  if (v11Problems.length) throw new GovernedOrderError(`order_v11_invalid:${v11Problems.slice(0, 4).join(",")}`);

  const resourceIds = new Set(order.resources.map((r) => r.id));
  for (const e of order.evidence) if (!resourceIds.has(e.resourceId)) throw new GovernedOrderError(`evidence_resource_unknown:${e.id}`);

  // Misconceptions: the order maps governed signals to resources; it cannot add one, nor skip a LESSON-scope one.
  const governed = new Map(context.governedMisconceptions.map((m) => [m.signalId, m]));
  for (const signalId of Object.keys(order.misconceptions)) if (!governed.has(signalId)) throw new GovernedOrderError(`misconception_not_governed:${signalId}`);
  const detections = order.evidence.filter((e) => e.misconceptionDetection);
  const report: MisconceptionDetectionReport[] = [];
  for (const m of context.governedMisconceptions) {
    const mapping = order.misconceptions[m.signalId];
    if (!mapping) { if (m.scope === "LESSON") throw new GovernedOrderError(`misconception_unmapped:${m.signalId}`); continue; }
    for (const r of [mapping.instructionResourceId, mapping.assessmentResourceId]) if (!resourceIds.has(r)) throw new GovernedOrderError(`misconception_resource_unknown:${r}`);
    const representations = [...new Set(detections.map((e) => e.misconceptionDetection!.representation))];
    const items = detections.reduce((n, e) => n + e.misconceptionDetection!.items, 0);
    if (detections.length < mapping.minimumDistinctDetections || representations.length < mapping.minimumDistinctDetections)
      throw new GovernedOrderError(`misconception_detection_insufficient:${m.signalId}:${detections.length}tasks/${representations.length}representations<${mapping.minimumDistinctDetections}`);
    report.push({ signalId: m.signalId, scope: m.scope, detectionTasks: detections.map((e) => e.id), representations, detectionItems: items,
      minimumDistinctDetections: mapping.minimumDistinctDetections });
  }

  const objectiveIds = context.objectives.map((o) => o.id);
  const moePin = { id: "moe-structured-v1", version: source.reportVersion, sha256: sha256(readFileSync(moeStructuredFile(cwd))),
    sourceRef: "curriculum/structured/moe-structured-v1.json" };
  const releasePin = { id: bound.release.id, version: bound.release.version, sha256: deterministicReleaseIdentity(bound.release), sourceRef: bound.sourceRef };
  const orderPin = { id: order.orderId, version: order.schemaVersion === ORDER_V11 ? "1.1.0" : "1.0.0", sha256: sha256(orderBytes), sourceRef: input.orderPath };

  const blueprint = sealBlueprint({
    schemaVersion: UNIT_BLUEPRINT_V4_VERSION, instructionStandard: V4_INSTRUCTION_STANDARD, blueprintId: `${order.unit.unitId}-governed`, version: "1.0.0",
    grade: context.grade, subject: context.subject, unitId: order.unit.unitId, title: order.unit.title, repositoryCommit: input.repositoryCommit,
    sources: [moePin, releasePin, orderPin],
    objectives: context.objectives.map((o) => ({ id: o.id, kind: "NATIONAL" as const, statement: o.statement, sourceId: moePin.id, sourcePointer: o.id,
      scope: "REQUIRED" as const, mapping: "SOURCE_PINNED" as const })),
    outcomes: [{ id: `${order.unit.unitId}-outcome`, objectiveIds, demonstration: Object.values(order.distinctions).join("; ") }],
    prerequisites: [],
    misconceptions: report.map((r) => {
      const mapping = order.misconceptions[r.signalId], governedEntry = governed.get(r.signalId)!;
      return { id: r.signalId, objectiveId: objectiveIds[0], description: governedEntry.label, instructionResourceId: mapping.instructionResourceId,
        assessmentResourceId: mapping.assessmentResourceId, responsePattern: mapping.responsePattern };
    }),
    resources: order.resources.map((r) => ({ ...r, objectiveIds })) as UnitBlueprint["resources"],
    sequence: order.sequence.map(({ window: _w, dueRule: _d, ...s }) => ({ ...s, objectiveIds })),
    assessmentPlan: order.evidence.map((e) => ({
      id: e.id, resourceId: e.resourceId, itemIds: Array.from({ length: e.items }, (_, i) => `${e.id}-item-${i + 1}`), kind: e.kind, objectiveIds,
      scaffold: e.scaffold, timing: e.timing, ...(e.delayDays ? { delayDays: e.delayDays } : {}), context: e.context, scoring: e.scoring,
      ...(e.optional ? { optional: true } : {}), ...(e.contextTags ? { contextTags: e.contextTags } : {}), source: "EXCELLENCE_PLAN" as const, ref: `${order.orderId}#${e.id}`,
    })),
    // The blueprint keeps the 1.0.0 support shape; 1.1.0 additions travel in packageRequirements.orderV11.
    support: { differentiation: order.support.differentiation, accessibility: order.support.accessibility, offline: order.support.offline },
    provenance: [moePin, releasePin, orderPin],
    legacy: [],
    unresolved: [
      "GAM_ITEM_DESIGN_PENDING_T2", "MISCONCEPTION_ITEM_LEVEL_POLICY_MAPPING_PENDING", "CLASSROOM_FEASIBILITY_DECLARED_NOT_VALIDATED",
      "DELAYED_COMPONENTS_NEED_D_RET_SCHEDULER", "ACADEMIC_REVIEW_REQUIRED", "ATLAS_TECHNICAL_REVIEW_REQUIRED",
    ],
    packageRequirements: {
      sourceSpec: orderPin, generationState: "SPEC_ONLY", demoOnly: true, humanApproved: false,
      mode: order.requirements.mode, durationMinutes: order.requirements.durationMinutes, phases: order.requirements.phases,
      assessments: order.requirements.assessments.map(({ markingAuthority: _m, ...a }) => a), answerValidation: order.requirements.answerValidation,
      // 1.0.0 safety strings keep the content-text rule; 1.1.0 controls are gated by registered enforcers (orderV11.safetyControls).
      safety: order.requirements.safety.filter((s): s is string => typeof s === "string"), misconceptions: report.map((r) => r.signalId), integrationRequirements: order.requirements.integrationRequirements,
      standardsStatus: "UNREVIEWED_NOT_CLAIMED",
      ...(order.schemaVersion === ORDER_V11 ? { orderV11: {
        deliveryWindows: Object.fromEntries(Object.entries(order.requirements.deliveryWindows ?? {}).filter(([k]) => k !== "accommodations")) as Record<string, z.infer<typeof import("./orderV11").deliveryWindowSchema>>,
        accommodations: order.requirements.deliveryWindows?.accommodations ?? [],
        evidenceWindows: Object.fromEntries(order.evidence.map((e) => [e.id, e.measuredEvidence === false ? null : e.deliveryWindow ?? null])),
        unmeasuredEvidence: order.evidence.filter((e) => e.measuredEvidence === false).map((e) => e.id),
        markingAuthority: Object.fromEntries(order.requirements.assessments.filter((a) => a.markingAuthority).map((a) => [a.id, a.markingAuthority!])),
        safetyControls: order.requirements.safety.filter((s): s is z.infer<typeof safetyControlSchema> => typeof s !== "string")
          .map((s) => ({ ...s, enforcement: Object.hasOwn(SAFETY_ENFORCERS, s.id) ? "ENFORCED" as const : "PENDING" as const })),
        watchFor: order.support.watchFor ?? [],
        ...(order.support.contexts ? { contexts: order.support.contexts } : {}),
        teacherGuideMustInclude: order.support.teacherGuideMustInclude ?? [],
        sequenceRules: order.sequence.filter((s) => s.window || s.dueRule).map((s) => ({ resourceId: s.resourceId, ...(s.window ? { window: s.window } : {}), ...(s.dueRule ? { dueRule: s.dueRule } : {}) })),
      } } : {}),
    },
  } as Omit<UnitBlueprint, "contentHash">);
  return Object.freeze({ blueprint, context, orderPin, misconceptionDetection: Object.freeze(report) });
}
