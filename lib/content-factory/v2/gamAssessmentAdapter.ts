import { parseCandidateAssessmentV2 } from "@/lib/assessment/v2/parse";
import { validateDefinition, validateForm, validateItem } from "@/lib/assessment/v2/validator";
import { closesLesson, type UnitBlueprint } from "./blueprint";
import type { FactoryArtifact } from "./types";

/**
 * Q4 slice 2 (CoS 12-07, M1): a factory package's END_OF_LESSON quiz as the exact candidate Assessment V2 that GAM's REGISTER
 * operation accepts. The candidate is the factory artifact's own authoritative definition/form/items/specs (never a learner
 * copy), validated by the same Assessment V2 validators GAM runs, labelled as GAM's synthetic demo requires, and bound to the
 * artifact and blueprint content hashes.
 *
 * The adapter never invents a sub-form. A form's hash, definition pin and scoring blueprint (totals, objective coverage)
 * belong to Assessment V2 design (T2's authority), so a form is served only when its items are EXACTLY the end-of-lesson
 * tasks of the requested delivery window; otherwise it is refused (gam_adapter_form_spans_delivery_windows).
 * Specs travel to GAM server-side for scoring and moderation; GAM itself projects items for learners.
 */
export const GAM_DEMO_LABEL = "SYNTHETIC_DEMO_NOT_ACCEPTED_CURRICULUM" as const;

type Blueprint = Pick<UnitBlueprint, "assessmentPlan" | "contentHash" | "packageRequirements">;
export type GamAssessmentInput = Readonly<{ blueprint: Blueprint; artifacts: readonly FactoryArtifact[]; resourceId: string; window?: string }>;

const fail = (code: string): never => { throw new Error(`gam_adapter_${code}`); };
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);

export function toGamAssessment(input: GamAssessmentInput) {
  const matches = input.artifacts.filter((a) => a.id === input.resourceId);
  if (matches.length !== 1) return fail(matches.length ? "artifact_duplicated" : "artifact_missing");
  const artifact = matches[0];
  if (artifact.payload.kind !== "ASSESSMENT") return fail("not_assessment");

  // Which tasks this delivery serves: the resource's END_OF_LESSON / NEXT_SCHOOL_DAY tasks, in the named 1.1 window when the order has windows.
  const windows = input.blueprint.packageRequirements?.orderV11?.evidenceWindows;
  if (windows && input.window === undefined) fail("window_required");
  const tasks = input.blueprint.assessmentPlan.filter((t) => t.resourceId === input.resourceId && closesLesson(t)
    && (!windows || (Object.hasOwn(windows, t.id) && windows[t.id] === input.window)));
  if (!tasks.length) fail("no_end_of_lesson_tasks");
  const itemIds = tasks.flatMap((t) => t.itemIds);

  const { kind: _kind, ...candidate } = artifact.payload;
  let parsed: ReturnType<typeof parseCandidateAssessmentV2>;
  try { parsed = parseCandidateAssessmentV2(candidate); } catch { return fail("parse_failed"); }
  // The form must be exactly the served tasks' items: no sub-form is ever cut from a wider form.
  if (!same(parsed.form.items.map((r) => r.itemId), itemIds)) fail("form_spans_delivery_windows");

  const items = new Map(parsed.items.map((i) => [`${i.itemId}@${i.version}`, i]));
  const issues = [...validateDefinition(parsed.definition).issues, ...validateForm(parsed.form, parsed.definition, items).issues,
    ...parsed.items.flatMap((i) => validateItem(i, parsed.specs.find((s) => s.itemId === i.itemId && s.itemVersion === i.version)).issues)];
  if (issues.length) fail(`invalid:${issues.slice(0, 4).map((i) => (i as { code?: string }).code ?? JSON.stringify(i).slice(0, 60)).join(",")}`);

  return Object.freeze({
    label: GAM_DEMO_LABEL,
    assessment: { definition: parsed.definition, form: parsed.form, items: parsed.items, specs: parsed.specs },
    provenance: Object.freeze({ resourceId: input.resourceId, artifactContentHash: artifact.contentHash, blueprintContentHash: input.blueprint.contentHash,
      window: input.window ?? null, itemIds: Object.freeze(itemIds) }),
  });
}
