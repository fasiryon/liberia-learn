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
/** A real calendar date, YYYY-MM-DD (no rollover such as 2026-02-30). */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "valid_calendar_date_required");
/**
 * `closures`: the school's closure and holiday dates; on one, EVERY class has an empty day (CoS P1-E, 12-16).
 *
 * INTERIM ADAPTER (CoS ruling 12-16), DEMO WORLD ONLY, LAUNCH BLOCKER FOR A REAL SCHOOL. The eventual sole source is
 * D-RET's SchoolClosure table (immutable rows, an explicit deletion basis, a governed and audited writer). This JSON
 * list has none of that: a school admin can edit a past closure through the config, which the audit hash chain
 * records but does not prevent. Every reader goes through schoolClosureDates() below, the ONE seam. When D-RET M1
 * merges: the seam reads SchoolClosure, this schema refuses `closures`, and any existing config closures move through
 * D-RET's governed writer (audited), never copied raw. Optional, so configs written without it keep the same hash.
 */
export const schoolRotationConfigSchema = z.strictObject({
  version: z.literal("school-rotation/1.0.0"),
  schoolId: z.string().min(1).max(128),
  scheduleModel: z.enum(SCHEDULE_MODELS),
  rotations: z.array(rotationSchema).max(64),
  closures: z.array(isoDate).max(3660).optional(),
}).superRefine((value, ctx) => {
  if (value.closures && new Set(value.closures).size !== value.closures.length)
    ctx.addIssue({ code: "custom", message: "duplicate_closure_date" });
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

/** THE closure seam (CoS P1-E condition 1): every closure reader goes through here, so moving to SchoolClosure is one change. */
export function schoolClosureDates(read: ScheduleRead): ReadonlySet<string> {
  return new Set(read.status === "OK" ? read.config.closures ?? [] : []);
}

/** A 10-day pattern that repeats every 5 days is weekday-fixed (C2): each weekday always has the same day type. */
const weekdayFixed = (rotation: Rotation) => rotation.pattern.slice(0, 5).every((day, i) => day === rotation.pattern[i + 5]);
/**
 * The rotations as they apply ON `iso`, with the school's closures merged in at read time, so a rotation never needs a
 * copy of the list and the two cannot disagree. A continuous rotation (G9) takes every closure, so a closure does not
 * advance it. A weekday-fixed rotation (C2) takes only `iso` itself when it is closed: that day resolves to NONE, while
 * the other weekdays keep their fixed type (entering every closure would shift C2's approved allocation).
 * Rotation-level nonInstructionalDates stay for rotation-specific exceptions.
 */
export function rotationsOnDate(rotations: readonly Rotation[], closures: ReadonlySet<string>, iso: string): Rotation[] {
  if (!closures.size) return [...rotations];
  return rotations.map((rotation) => {
    const add = weekdayFixed(rotation) ? (closures.has(iso) ? [iso] : []) : [...closures];
    const merged = [...new Set([...rotation.nonInstructionalDates, ...add])].sort();
    return merged.length === rotation.nonInstructionalDates.length ? rotation : { ...rotation, nonInstructionalDates: merged };
  });
}

type SlotLike = { classId: string; periodLabel: string; startTime: string | null; endTime: string | null };
/**
 * Today's rows per class. Block classes need a usable BLOCK_90 rotation or yield nothing (reported); others unchanged.
 * On a school closure every class has a legitimate empty day (0 rows, not reported), except that a block class whose
 * rotation does not cover the date (before its anchor, or no usable rotation) is still reported as unavailable.
 */
export function scheduleForDay<T extends SlotLike>(read: ScheduleRead, slots: readonly T[], date: Date): { slots: T[]; unavailableClassIds: string[] } {
  const iso = date.toISOString().slice(0, 10), out: T[] = [], unavailable: string[] = [];
  const closures = schoolClosureDates(read), closed = closures.has(iso);
  const rotations = read.status === "OK" && read.config.scheduleModel === "BLOCK_90" ? rotationsOnDate(read.config.rotations, closures, iso) : null;
  for (const classId of [...new Set(slots.map((s) => s.classId))]) {
    const own = slots.filter((s) => s.classId === classId);
    // Block-scheduled if its rows carry A/B labels OR a BLOCK_90 rotation names it (CoS P2-3: a named class with
    // unlabelled rows is a data error and must not fall through as traditional).
    const named = rotations?.some((r) => r.classIds.includes(classId)) ?? false;
    if (!named && !own.some((s) => BLOCK_LABEL.test(s.periodLabel))) { if (!closed) out.push(...own); continue; }
    const rotation = rotations?.find((r) => r.classIds.includes(classId));
    // A date before the rotation's anchor is not covered by the configuration (unlike a closure): unavailable.
    const selected = rotation && iso >= rotation.anchorDate ? selectRotationSlots(rotations!, [classId], own, iso) : null;
    if (!selected) { unavailable.push(classId); continue; }
    if (!closed) out.push(...selected.slots);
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
  { rotations: Rotation[]; schoolSchedule: SchoolScheduleConfig | null; closures: ReadonlySet<string> } | null {
  const legacy = policyRotations ?? [];
  if (read.status === "UNREADABLE") return null;
  if (read.status === "OK") return legacy.length ? null :
    { rotations: rotationsInForce(read) ?? [], schoolSchedule: read.config, closures: schoolClosureDates(read) };
  return { rotations: [...legacy], schoolSchedule: null, closures: schoolClosureDates(read) };
}
