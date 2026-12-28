/**
 * Reviewed governed-order authority (owner 2026-11-19, B3 APPROVED + §2 "Factory validator"): the ONLY way an order other
 * than the original multiplication recipe reaches the factory command. It extends the existing validation chain; it adds
 * no generator and no second contract:
 *
 *   registry entry (committed, exact) → order bytes pinned by sha256 → release identity pinned and equal to the governed
 *   release → objective ids equal → academic review ACCEPTED for exactly these bytes (review file pinned) → reviewed
 *   materials pinned → buildGovernedOrder (authority, misconception detection) → validatePackagePlan (unchanged gate).
 *
 * Every step fails closed with a reason code. There is no path argument, no wildcard and no status that bypasses review:
 * an order that is registered but not academically accepted is refused (`order_review_not_accepted`). The multiplication
 * order keeps its existing path in the CLI untouched.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { buildGovernedOrder, governedOrderSchema, governedReleaseIdentity, governedTemplateCell, templateCellBindingIdentity, type GovernedOrderBuild } from "./governedOrder";
import type { TemplateCell } from "@/lib/learning-authority/templateCell";
import type { AuthoringContext } from "@/lib/curriculum/v2/authoringContext";
import { validatePackagePlan } from "./packageContract";

export const REVIEWED_ORDER_REGISTRY_VERSION = "factory-reviewed-orders/1.0.0" as const;
export const REVIEWED_ORDER_REGISTRY_PATH = "curriculum/factory-orders/reviewed-orders.json";
/** One file per role: the lesson candidate (LESSON_AUTHOR), the item table (ASSESSMENT_DESIGNER), the teacher documents. */
export const MATERIAL_ROLES = ["LESSON_CANDIDATE", "AUTHORED_ITEMS", "TEACHER_DOCUMENTS"] as const;
export type MaterialRole = (typeof MATERIAL_ROLES)[number];
const hex64 = z.string().regex(/^[a-f0-9]{64}$/);
const repoPath = (prefix: string) => z.string().refine(p => p.startsWith(prefix) && !p.includes("\\") && path.posix.normalize(p) === p && !p.split("/").includes(".."), "path_outside_authorized_root");
const pinnedFile = (prefix: string) => z.strictObject({ path: repoPath(prefix), sha256: hex64 });

const entrySchema = z.strictObject({
  orderId: z.string().regex(/^GO-[A-Z0-9-]+$/),
  orderPath: repoPath("curriculum/factory-orders/"), orderSha256: hex64,
  releaseId: z.string().min(1), releaseIdentity: hex64, objectiveIds: z.array(z.string().min(1)).min(1),
  /**
   * The authority chain release -> template cell -> objective -> concept (owner 2026-11-20, decision 4), pinned:
   * the cell's id, version and binding-scoped identity, its OWN review state (reported as-is; never upgraded here), and the
   * exact concept ids each objective must resolve to.
   */
  templateCell: z.strictObject({ id: z.string().min(1), version: z.string().min(1), bindingIdentity: hex64, reviewState: z.enum(["UNREVIEWED", "IN_REVIEW", "REVIEWED"]) }),
  objectiveConcepts: z.record(z.string(), z.array(z.string().min(1)).min(1)),
  review: z.strictObject({
    academic: z.discriminatedUnion("status", [
      z.strictObject({ status: z.literal("PENDING_ACADEMIC_REVIEW"), note: z.string().min(1) }),
      z.strictObject({ status: z.literal("ACCEPTED"), reviewer: z.string().min(1), reviewedOrderSha256: hex64, review: pinnedFile("artifacts/authoring-drafts/reviews/") }),
    ]),
    // Atlas #1: a PASS is bound to the exact reviewed commit and a pinned verdict file; a bare "ATLAS_PASS" is no longer valid.
    technical: z.union([z.literal("PENDING_ATLAS"), z.strictObject({ status: z.literal("ATLAS_PASS"), reviewedSourceCommit: z.string().regex(/^[a-f0-9]{40}$/),
      verdict: pinnedFile("artifacts/v4-coordination/") })]),
  }),
  /**
   * The reviewed authored materials the fixture run may serve, each with an explicit ROLE and the exact top-level FIELD
   * that holds the payload (owner 2026-11-19: explicit pinned path + expected structure; never selected by file name or
   * modification time). Empty until B1 content is reviewed.
   */
  materials: z.array(z.strictObject({ role: z.enum(MATERIAL_ROLES), path: repoPath("artifacts/authoring-drafts/"), sha256: hex64,
    field: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).nullable() })),
});
export const reviewedOrderRegistrySchema = z.strictObject({ schemaVersion: z.literal(REVIEWED_ORDER_REGISTRY_VERSION), orders: z.array(entrySchema) });
export type ReviewedOrderRegistry = z.infer<typeof reviewedOrderRegistrySchema>;
export type ReviewedOrderEntry = z.infer<typeof entrySchema>;

export class ReviewedOrderError extends Error { constructor(readonly code: string) { super(`reviewed_order_refused:${code}`); this.name = "ReviewedOrderError"; } }
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

export function loadReviewedOrderRegistry(cwd = process.cwd()): ReviewedOrderRegistry {
  return reviewedOrderRegistrySchema.parse(JSON.parse(readFileSync(path.join(cwd, REVIEWED_ORDER_REGISTRY_PATH), "utf8")));
}

/** Each role's payload: the parsed JSON at the declared field (or the whole file when field is null). */
export type ResolvedReviewedOrder = GovernedOrderBuild & { entry: ReviewedOrderEntry; materials: Readonly<Partial<Record<MaterialRole, unknown>>> };

/**
 * The pinned authority chain, checked in order (each fails closed):
 *   cell id/version -> cell bound to this release -> binding identity -> the cell's own review state -> every objective
 *   resolves to exactly its pinned concepts in the governed context (which already required each concept to exist in the
 *   release, authoringContext.ts:114) -> the context carries the pinned release identity.
 */
export function verifyAuthorityChain(entry: Pick<ReviewedOrderEntry, "releaseId" | "releaseIdentity" | "objectiveIds" | "templateCell" | "objectiveConcepts">,
  cell: TemplateCell, context: Pick<AuthoringContext, "objectives" | "release">): void {
  if (cell.id !== entry.templateCell.id || cell.version !== entry.templateCell.version) throw new ReviewedOrderError("template_cell_version_mismatch");
  if (cell.releaseId !== entry.releaseId) throw new ReviewedOrderError("template_cell_release_mismatch");
  if (templateCellBindingIdentity(cell) !== entry.templateCell.bindingIdentity) throw new ReviewedOrderError("template_cell_identity_mismatch");
  if (cell.authority.liberiaLearnReviewState !== entry.templateCell.reviewState) throw new ReviewedOrderError("template_cell_review_state_mismatch");
  if (context.release.identity !== entry.releaseIdentity) throw new ReviewedOrderError("context_release_identity_mismatch");
  const pinned = Object.keys(entry.objectiveConcepts).sort();
  if (pinned.join("|") !== [...entry.objectiveIds].sort().join("|")) throw new ReviewedOrderError("objective_concepts_pin_incomplete");
  for (const objectiveId of entry.objectiveIds) {
    const resolved = context.objectives.find(o => o.id === objectiveId);
    const expected = [...entry.objectiveConcepts[objectiveId]].sort();
    if (!resolved || [...resolved.conceptIds].sort().join("|") !== expected.join("|")) throw new ReviewedOrderError(`objective_concept_mismatch:${objectiveId}`);
  }
}

/** Resolve an order id to a sealed, gate-valid blueprint + governed context, or refuse with an exact reason. */
/**
 * `pinnedFilesRoot` (tests only; the CLI never passes it) relocates ONLY the registry-pinned files (order, review, materials),
 * whose bytes are still verified against the pins. The governed authority (MOE source, release) always comes from the repo.
 */
/**
 * Superseded order versions (CoS 12-07): ENFORCED in code, not only noted in the registry. A superseded order can never
 * be resolved for a run, whatever its registry review status says later (even ACCEPTED). Adding an entry is a reviewed change.
 */
export const SUPERSEDED_ORDERS: Readonly<Record<string, { by: string; reason: string }>> = Object.freeze({
  "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3": { by: "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", reason: "REVISE (ChatGPT 2026-12-07)" },
});

export function resolveReviewedOrder(orderId: string, input: { repositoryCommit: string; registry?: ReviewedOrderRegistry; pinnedFilesRoot?: string }): ResolvedReviewedOrder {
  const cwd = input.pinnedFilesRoot ?? process.cwd();
  const registry = reviewedOrderRegistrySchema.parse(input.registry ?? loadReviewedOrderRegistry());
  const matches = registry.orders.filter(o => o.orderId === orderId);
  if (matches.length !== 1) throw new ReviewedOrderError(matches.length ? "order_registered_twice" : "order_not_registered");
  const entry = matches[0];
  if (Object.hasOwn(SUPERSEDED_ORDERS, entry.orderId)) throw new ReviewedOrderError(`order_superseded:${entry.orderId}:by:${SUPERSEDED_ORDERS[entry.orderId].by}`);
  const read = (file: { path: string; sha256: string }, code: string) => {
    const full = path.join(cwd, file.path);
    if (!existsSync(full)) throw new ReviewedOrderError(`${code}_missing:${file.path}`);
    const bytes = readFileSync(full, "utf8");
    if (sha256(bytes) !== file.sha256) throw new ReviewedOrderError(`${code}_bytes_mismatch:${file.path}`);
    return bytes;
  };
  const orderBytes = read({ path: entry.orderPath, sha256: entry.orderSha256 }, "order");
  const order = governedOrderSchema.parse(JSON.parse(orderBytes));
  if (order.orderId !== entry.orderId) throw new ReviewedOrderError("order_id_mismatch");
  if (order.authority.releaseId !== entry.releaseId) throw new ReviewedOrderError("order_release_mismatch");
  const identity = governedReleaseIdentity(entry.releaseId);
  if (!identity) throw new ReviewedOrderError(`release_not_governed:${entry.releaseId}`);
  if (identity !== entry.releaseIdentity) throw new ReviewedOrderError("release_identity_mismatch");
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set(a).size === a.length && a.every(x => b.includes(x));
  if (!same(order.authority.objectiveIds, entry.objectiveIds)) throw new ReviewedOrderError("order_objective_binding_mismatch");
  const cell = governedTemplateCell(entry.releaseId);
  if (!cell) throw new ReviewedOrderError(`template_cell_not_governed:${entry.releaseId}`);
  const built = buildGovernedOrder({ orderPath: entry.orderPath, repositoryCommit: input.repositoryCommit, orderBytes });
  verifyAuthorityChain(entry, cell, built.context);
  const academic = entry.review.academic;
  if (academic.status !== "ACCEPTED") throw new ReviewedOrderError("order_review_not_accepted");
  if (academic.reviewedOrderSha256 !== entry.orderSha256) throw new ReviewedOrderError("order_review_for_other_bytes");
  read(academic.review, "review_evidence");
  const materials: Partial<Record<MaterialRole, unknown>> = {};
  for (const m of entry.materials) {
    if (m.role in materials) throw new ReviewedOrderError(`material_role_duplicated:${m.role}`);
    const parsed = JSON.parse(read(m, "material")) as Record<string, unknown>;
    if (m.field !== null && !(parsed && typeof parsed === "object" && Object.hasOwn(parsed, m.field))) throw new ReviewedOrderError(`material_field_missing:${m.role}:${m.field}`);
    materials[m.role] = m.field === null ? parsed : parsed[m.field];
  }
  const plan = validatePackagePlan(built.blueprint);
  if (!plan.valid) throw new ReviewedOrderError(`order_package_plan_invalid:${plan.problems.join(",")}`);
  return { ...built, entry, materials };
}
