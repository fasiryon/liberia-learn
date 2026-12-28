/**
 * Order-adjacent factory rules (owner rule 5, 12-14: no order-specific constants in factory core). Core holds only
 * generic mechanisms and the absolute call maximum; everything specific to one order lives in a governed data file next
 * to that order (`<order>.factory-rules.json`), bound to the order's exact sha256 and loaded only when that matches the
 * hash-verified blueprint provenance. Missing file: no rules (general ceiling, general completeness text). Malformed,
 * mismatched or extra-key file: refused (fail closed). A rules file can never raise the ceiling above HARD_CALL_CEILING.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { UnitBlueprint } from "./blueprint";

/** The general call ceiling (unchanged by owner D3). */
export const GENERAL_CALL_CEILING = 30;
/** Absolute core maximum: generic safety constant, not an order constant. No data file can request more. */
export const HARD_CALL_CEILING = 39;
export const ORDER_RULES_VERSION = "factory-order-rules/1.0.0" as const;
export const PHASE_ROLES = ["RETRIEVAL", "EXPLICIT_MODEL", "GUIDED_PRACTICE", "INDEPENDENT_WORK", "ASSESSMENT"] as const;
export type PhaseRole = (typeof PHASE_ROLES)[number];
/** Generic, deterministic solution checks a method may declare (verified from the demonstration's countable picture). */
export const METHOD_CHECKS = ["SELECTED_OVER_TOTAL", "EQUAL_GROUPS"] as const;
export type MethodCheck = (typeof METHOD_CHECKS)[number];
export const METHOD_ID = z.string().regex(/^[A-Z][A-Z0-9_]{0,19}$/);

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().trim().min(12).max(4000);

export const orderRulesSchema = z.strictObject({
  schemaVersion: z.literal(ORDER_RULES_VERSION),
  orderId: z.string().regex(/^GO-[A-Z0-9-]+$/),
  orderSha256: sha,
  /** Optional order-scoped ceiling: must cite its authority; never above HARD_CALL_CEILING, never below the general one. */
  callCeiling: z.strictObject({
    calls: z.number().int().min(GENERAL_CALL_CEILING).max(HARD_CALL_CEILING),
    authority: z.string().min(8).max(80), scope: z.string().min(4).max(80),
    usdCapUnchanged: z.literal(25), paidRunAuthorization: z.literal(false),
  }).optional(),
  completeness: z.strictObject({
    version: z.string().min(3).max(40), author: z.string().min(2).max(40), carriedBy: z.string().max(200),
    common: text, resources: z.record(id, text),
  }).optional(),
  /** C5 lesson completeness requirements (T2 completeness criteria 12-14, LESSON row). Absent: a planned LESSON is REJECTed. */
  lessonRequirements: z.strictObject({
    version: z.string().min(3).max(40), author: z.string().min(2).max(40), source: z.string().min(8).max(200),
    requiredTerms: z.array(z.string().min(1).max(60)).min(1).max(30),
    minWorkedExamples: z.number().int().min(1).max(10), minGuidedAttempts: z.number().int().min(1).max(10),
    /**
     * Per-method minima (T2 M1 REVISE 12-17: one worked model AND one guided response with corrective feedback and retry
     * for EACH method). methodId names a teacherGuide.methods entry: that entry's check is the single method definition.
     */
    methods: z.array(z.strictObject({ methodId: METHOD_ID, minWorkedExamples: z.number().int().min(1).max(5), minGuidedAttempts: z.number().int().min(1).max(5) }))
      .min(1).max(8).optional(),
  }).optional(),
  teacherGuide: z.strictObject({
    sectionRequirements: z.strictObject({ version: z.string().min(3).max(40), author: z.string().min(2).max(40), sections: z.record(id, text) }),
    phaseRoles: z.record(id, z.enum(PHASE_ROLES)),
    /** Methods the EXPLICIT_MODEL phase must demonstrate once each and GUIDED_PRACTICE must practise (T2 C2b). */
    methods: z.strictObject({ version: z.string().min(3).max(40), author: z.string().min(2).max(40),
      required: z.array(z.strictObject({ methodId: METHOD_ID, check: z.enum(METHOD_CHECKS), summary: text })).min(1).max(8) }).optional(),
  }).optional(),
});
export type OrderRules = z.infer<typeof orderRulesSchema>;
/** What a run binds to: the parsed rules, their path and the sha256 of their LF-normalized bytes (= the committed blob). */
export type LoadedOrderRules = { path: string; sha256: string; rules: OrderRules };

const ORDER_DIR = "curriculum/factory-orders/";
/** The order's own pin inside the hash-verified blueprint provenance. */
export function orderPinOf(blueprint: UnitBlueprint) {
  // No provenance means no order pin: no rules and the general ceiling (fail-safe), never an inferred order.
  const pins = (blueprint.provenance ?? []).filter((p) => p.sourceRef.startsWith(ORDER_DIR) && /^GO-/.test(p.id));
  if (pins.length > 1) throw new Error("factory_order_rules_ambiguous_order_pin");
  return pins[0] ?? null;
}
export type LessonMethodRequirement = { methodId: string; check: MethodCheck; minWorkedExamples: number; minGuidedAttempts: number };
export type LessonRequirements = { requiredTerms: readonly string[]; minWorkedExamples: number; minGuidedAttempts: number; methods?: readonly LessonMethodRequirement[] };
/**
 * The lesson requirements a run's completeness check uses, or null (no rules / none carried): never a code default.
 * A per-method requirement naming a method the rules do not define, or naming one twice, is refused (fail closed).
 */
export function lessonRequirementsOf(loaded: LoadedOrderRules | null): LessonRequirements | null {
  const l = loaded?.rules.lessonRequirements;
  if (!l) return null;
  const base = { requiredTerms: [...l.requiredTerms], minWorkedExamples: l.minWorkedExamples, minGuidedAttempts: l.minGuidedAttempts };
  if (!l.methods) return base;
  const defined = new Map((loaded!.rules.teacherGuide?.methods?.required ?? []).map((m) => [m.methodId, m.check]));
  const seen = new Set<string>();
  const methods = l.methods.map((m) => {
    const check = defined.get(m.methodId);
    if (!check) throw new Error(`factory_order_rules_lesson_method_undefined:${m.methodId}`);
    if (seen.has(m.methodId)) throw new Error(`factory_order_rules_lesson_method_duplicate:${m.methodId}`);
    seen.add(m.methodId);
    return { methodId: m.methodId, check, minWorkedExamples: m.minWorkedExamples, minGuidedAttempts: m.minGuidedAttempts };
  });
  return { ...base, methods };
}
export const rulesPathFor = (orderSourceRef: string) => orderSourceRef.replace(/\.json$/, ".factory-rules.json");
/** sha256 over LF-normalized bytes: equals `git show HEAD:<path> | sha256sum` for an LF-committed file under autocrlf. */
export const rulesSha256 = (bytes: string) => createHash("sha256").update(bytes.replace(/\r\n/g, "\n"), "utf8").digest("hex");

export function parseOrderRules(bytes: string, blueprint: UnitBlueprint, path: string): LoadedOrderRules {
  let value: unknown;
  try { value = JSON.parse(bytes); } catch { throw new Error("factory_order_rules_invalid:not_json"); }
  const parsed = orderRulesSchema.safeParse(value);
  if (!parsed.success) throw new Error(`factory_order_rules_invalid:${parsed.error.issues.slice(0, 4).map((i) => `${i.code}@${i.path.join(".") || "$"}`).join(",")}`);
  assertRulesBound(blueprint, parsed.data);
  return { path, sha256: rulesSha256(bytes), rules: parsed.data };
}

export function assertRulesBound(blueprint: UnitBlueprint, rules: OrderRules): void {
  const pin = orderPinOf(blueprint);
  if (!pin || pin.id !== rules.orderId || pin.sha256 !== rules.orderSha256) throw new Error("factory_order_rules_mismatch");
}

/** Loads the rules file next to the blueprint's order, if any. `root` is the repository root holding the pinned files. */
export function loadOrderRules(blueprint: UnitBlueprint, root = "."): LoadedOrderRules | null {
  const pin = orderPinOf(blueprint);
  if (!pin) return null;
  const path = rulesPathFor(pin.sourceRef);
  const file = join(root, path);
  if (!existsSync(file)) return null;
  return parseOrderRules(readFileSync(file, "utf8"), blueprint, path);
}

/** The run's call ceiling: the general one, or the order-scoped one from bound rules (never above HARD_CALL_CEILING). */
export function callCeiling(blueprint: UnitBlueprint, loaded: LoadedOrderRules | null): number {
  if (!loaded) return GENERAL_CALL_CEILING;
  assertRulesBound(blueprint, loaded.rules);
  return Math.min(loaded.rules.callCeiling?.calls ?? GENERAL_CALL_CEILING, HARD_CALL_CEILING);
}

/** CLI guard: a requested call budget above the loaded order's ceiling is refused before anything runs. */
export function assertCallsWithinCeiling(maxCalls: number, blueprint: UnitBlueprint, loaded: LoadedOrderRules | null): void {
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > callCeiling(blueprint, loaded)) throw new Error("factory_max_calls_over_order_ceiling");
}

/** Receipt pin of the rules a run used (null when the order has none). */
export const rulesReceipt = (loaded: LoadedOrderRules | null) =>
  loaded ? { path: loaded.path, sha256: loaded.sha256, schemaVersion: loaded.rules.schemaVersion, orderId: loaded.rules.orderId, orderSha256: loaded.rules.orderSha256 } : null;
