/**
 * A/B rotation as SCHOOL timetable configuration (CoS ruling F-2, owner scheduling correction 2026-12-15).
 * Stored in the existing school configuration store (PolicyConfig, scope SCHOOL), so there is no schema change.
 * The shape and semantics are the D-7 ones (rotationSchema / selectRotationSlots, unchanged): a Monday anchor, a
 * 10-day pattern and non-instructional dates that do not advance the rotation.
 * Additive: a school without a (single, valid) config is unchanged, and so is any class that no rotation names
 * (e.g. TRADITIONAL_45). The pilot preview policy still carries its own approved rotations, because they are part of its
 * approval binding. Converging the pilot onto this source is an open Atlas decision, not done silently.
 */
import { z } from "zod";
import { rotationSchema, selectRotationSlots, type Rotation } from "@/lib/curriculum/v4/rotation";

export const SCHOOL_ROTATION_POLICY_KEY = "SCHOOL_TIMETABLE_ROTATION";
export const schoolRotationConfigSchema = z.strictObject({
  version: z.literal("school-rotation/1.0.0"),
  schoolId: z.string().min(1).max(128),
  rotations: z.array(rotationSchema).max(64),
}).superRefine((value, ctx) => {
  const ids = value.rotations.map((r) => r.id), classes = value.rotations.flatMap((r) => r.classIds);
  if (new Set(ids).size !== ids.length || new Set(classes).size !== classes.length)
    ctx.addIssue({ code: "custom", message: "duplicate_rotation_or_class" });
});
export type SchoolRotationConfig = z.infer<typeof schoolRotationConfigSchema>;

type ConfigDb = { policyConfig?: { findMany: (args: any) => Promise<Array<{ config: unknown }>> } };

/** This school's rotations, or [] when there is no single valid active config (then nothing changes). */
export async function loadSchoolRotations(db: ConfigDb, schoolId: string): Promise<Rotation[]> {
  try {
    const rows = await db.policyConfig!.findMany({
      where: { policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId, isActive: true }, select: { config: true }, take: 2 });
    if (rows.length !== 1) return [];
    const parsed = schoolRotationConfigSchema.safeParse(rows[0].config);
    return parsed.success && parsed.data.schoolId === schoolId ? parsed.data.rotations : [];
  } catch {
    return [];
  }
}

/** Keeps each class's rows for the date's A/B day. Classes with no rotation (or where the selector declines) keep their rows. */
export function applySchoolRotations<T extends { classId: string; periodLabel: string; startTime: string | null; endTime: string | null }>(
  rotations: readonly Rotation[], slots: readonly T[], date: Date): T[] {
  if (!rotations.length) return [...slots];
  const iso = date.toISOString().slice(0, 10), out: T[] = [];
  for (const classId of [...new Set(slots.map((s) => s.classId))]) {
    const own = slots.filter((s) => s.classId === classId);
    if (!rotations.some((r) => r.classIds.includes(classId))) { out.push(...own); continue; }
    out.push(...(selectRotationSlots(rotations, [classId], own, iso)?.slots ?? own));
  }
  return out;
}
