import { prisma } from "@/lib/db";

/** Only confirmed absence or a valid opt-out permits single-factor teacher access. Never cache across requests. */
export async function teacherMfaRequired(actor: { role?: unknown; schoolId?: unknown }): Promise<boolean> {
  if (actor.role !== "TEACHER") return false;
  const schoolId = actor.schoolId;
  try {
    if (typeof schoolId !== "string" || !schoolId.trim()) throw new Error();
    const rows = await prisma.policyConfig.findMany({
      where: { scope: "SCHOOL", schoolId, policyKey: "SCHOOL_SECURITY_POLICY", isActive: true },
      select: { config: true, districtId: true },
      take: 2,
    });
    if (!rows.length) return false;
    const value = rows[0].config;
    if (rows.length !== 1 || rows[0].districtId !== null || !value || typeof value !== "object" ||
        Array.isArray(value) || value.version !== "1.0.0" || value.schoolId !== schoolId ||
        !["REQUIRED", "NOT_REQUIRED"].includes(String(value.teacherSecondFactor)) ||
        typeof value.teacherSecondFactor !== "string") throw new Error();
    return value.teacherSecondFactor === "REQUIRED";
  } catch {
    try {
      await prisma.auditLog.create({ data: {
        action: "auth.teacher_mfa.policy_unavailable", resourceType: "security_policy",
        schoolId: typeof schoolId === "string" ? schoolId : null,
      } });
    } catch { /* Audit unavailability never opens access. */ }
    throw Object.assign(new Error("Teacher security policy unavailable"), { status: 503 });
  }
}
