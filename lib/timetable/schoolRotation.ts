/**
 * The school's authoritative scheduling configuration (owner 2026-12-15, CoS ruling F-2 + CoS-INTERIM P1).
 * Stored in the existing school configuration store (PolicyConfig, scope SCHOOL), so there is no schema change. It
 * declares the school's model (TRADITIONAL_45 | BLOCK_90) and, for BLOCK_90, its A/B rotations with the D-7 semantics
 * (rotationSchema / selectRotationSlots, unchanged): a Monday anchor, a 10-day pattern, and non-instructional dates
 * that do not advance the rotation.
 *
 * FAILURE MODE (owner: "never eight overlapping blocks"): a class whose rows carry A/B block labels, or that a
 * BLOCK_90 rotation names, IS block-scheduled, and it requires a usable BLOCK_90 rotation. With no config, an ambiguous or malformed
 * config, a read error, a non-BLOCK_90 model, or a selection the D-7 selector declines, that class returns NO rows and
 * is reported as CONFIGURATION_UNAVAILABLE. It never returns both days. Untagged (traditional) classes are unchanged.
 */
import { z } from "zod";
import { BLOCK_LABEL, rotationSchema, selectRotationSlots, type Rotation } from "@/lib/curriculum/v4/rotation";

export const SCHOOL_ROTATION_POLICY_KEY = "SCHOOL_TIMETABLE_ROTATION";
export const SCHEDULE_MODELS = ["TRADITIONAL_45", "BLOCK_90"] as const;
export const schoolRotationConfigSchema = z.strictObject({
  version: z.literal("school-rotation/1.0.0"),
  schoolId: z.string().min(1).max(128),
  scheduleModel: z.enum(SCHEDULE_MODELS),
  rotations: z.array(rotationSchema).max(64),
}).superRefine((value, ctx) => {
  const ids = value.rotations.map((r) => r.id), classes = value.rotations.flatMap((r) => r.classIds);
  if (new Set(ids).size !== ids.length || new Set(classes).size !== classes.length)
    ctx.addIssue({ code: "custom", message: "duplicate_rotation_or_class" });
  if (value.scheduleModel === "TRADITIONAL_45" && value.rotations.length)
    ctx.addIssue({ code: "custom", message: "traditional_schedule_has_no_rotation" });
});
export type SchoolScheduleConfig = z.infer<typeof schoolRotationConfigSchema>;

type ConfigDb = { policyConfig?: { findMany: (args: any) => Promise<Array<{ config: unknown; policyKey?: string }>> } };
/** UNREADABLE = read error, ambiguous (two active) or malformed; NONE = no active config. */
export type ScheduleRead = { status: "OK"; config: SchoolScheduleConfig } | { status: "NONE" } | { status: "UNREADABLE" };

export async function readSchoolSchedule(db: ConfigDb, schoolId: string): Promise<ScheduleRead> {
  try {
    const rows = (await db.policyConfig!.findMany({
      where: { policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId, isActive: true },
      select: { config: true, policyKey: true }, take: 2 }))
      // Only rows that ARE this key (selected above), even if a store ignores the filter: never another policy's config.
      .filter((row) => row.policyKey === SCHOOL_ROTATION_POLICY_KEY);
    if (rows.length === 0) return { status: "NONE" };
    if (rows.length !== 1) return { status: "UNREADABLE" };
    const parsed = schoolRotationConfigSchema.safeParse(rows[0].config);
    return parsed.success && parsed.data.schoolId === schoolId ? { status: "OK", config: parsed.data } : { status: "UNREADABLE" };
  } catch {
    return { status: "UNREADABLE" };
  }
}

/** The rotations in force for a school, or null when a block schedule cannot be trusted (callers that deliver fail closed). */
export function rotationsInForce(read: ScheduleRead): Rotation[] | null {
  if (read.status === "NONE") return [];
  if (read.status === "UNREADABLE") return null;
  return read.config.scheduleModel === "BLOCK_90" ? read.config.rotations : [];
}

type SlotLike = { classId: string; periodLabel: string; startTime: string | null; endTime: string | null };
/** Today's rows per class. Block classes need a usable BLOCK_90 rotation or yield nothing (reported); others unchanged. */
export function scheduleForDay<T extends SlotLike>(read: ScheduleRead, slots: readonly T[], date: Date): { slots: T[]; unavailableClassIds: string[] } {
  const iso = date.toISOString().slice(0, 10), out: T[] = [], unavailable: string[] = [];
  const rotations = read.status === "OK" && read.config.scheduleModel === "BLOCK_90" ? read.config.rotations : null;
  for (const classId of [...new Set(slots.map((s) => s.classId))]) {
    const own = slots.filter((s) => s.classId === classId);
    // Block-scheduled if its rows carry A/B labels OR a BLOCK_90 rotation names it (CoS P2-3: a named class with
    // unlabelled rows is a data error and must not fall through as traditional).
    const named = rotations?.some((r) => r.classIds.includes(classId)) ?? false;
    if (!named && !own.some((s) => BLOCK_LABEL.test(s.periodLabel))) { out.push(...own); continue; }
    const rotation = rotations?.find((r) => r.classIds.includes(classId));
    // A date before the rotation's anchor is not covered by the configuration (unlike a closure): unavailable.
    const selected = rotation && iso >= rotation.anchorDate ? selectRotationSlots(rotations!, [classId], own, iso) : null;
    if (!selected) { unavailable.push(classId); continue; }
    out.push(...selected.slots);
  }
  return { slots: out, unavailableClassIds: unavailable };
}

/**
 * The rotation source for school-day DELIVERY (pilot preview), owner 12-15 "one source": the school's scheduling
 * configuration. Fails closed (null) when that configuration is unreadable, or when a preview policy still carries its
 * own rotations while the school has a configuration (two copies are never in force). A school with NO configuration
 * keeps the legacy policy rotations: the Atlas-accepted D-7 fixtures; their re-binding is on Atlas's 12-18 list.
 * schoolSchedule is what the approval binding must cover, so any configuration change makes approvals stale.
 */
export function pilotScheduleSource(read: ScheduleRead, policyRotations: readonly Rotation[] | undefined):
  { rotations: Rotation[]; schoolSchedule: SchoolScheduleConfig | null } | null {
  const legacy = policyRotations ?? [];
  if (read.status === "UNREADABLE") return null;
  if (read.status === "OK") return legacy.length ? null : { rotations: rotationsInForce(read) ?? [], schoolSchedule: read.config };
  return { rotations: [...legacy], schoolSchedule: null };
}
