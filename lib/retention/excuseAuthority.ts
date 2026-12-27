/**
 * D-RET excuse authority: a thin adapter over the shared class-authority service (FD-2 official permission,
 * T2 e1d4c649, Atlas PASS 2026-11-15). The interim mirror of `class.grade.official` is removed; the rules now live only in
 * lib/authz/classAuthority.ts: the class's own teacher OR an ADMIN of the class's school; a subject assignment never
 * grants it; the Class row is read FOR SHARE within the viewer's school on the caller's transaction client (held until
 * commit), and a row outside it is only classified (missing vs cross-school) and can only deny. No platform bypass.
 *
 * The exported name, signature and types are kept so lib/retention/excuse.ts and the accepted
 * __tests__/retention/excuse-authority.test.ts are unchanged. The excuse writer still owns the live account recheck,
 * the item FOR UPDATE lock, the conditional transition and the required audit in the same transaction.
 *
 * Call ONLY with the transaction client of the excuse write.
 */
import { authorizeClassAccessWithClient, type ClassAuthorityDecision } from "@/lib/authz/classAuthority";

type Viewer = Readonly<{ id: string; role: string; schoolId: string | null | undefined }>;
export type ExcuseAuthorityDb = Parameters<typeof authorizeClassAccessWithClient>[0];
export type ExcuseAuthorityDecision = ClassAuthorityDecision;

export async function authorizeRetentionExcuse(tx: ExcuseAuthorityDb, user: Viewer, classId: string): Promise<ExcuseAuthorityDecision> {
  const decision = await authorizeClassAccessWithClient(tx, { id: user.id, role: user.role as never, schoolId: user.schoolId ?? null }, {
    classId, fn: "class.grade.official",
  });
  // Main collapses a locked lookup miss into class_missing. Only refine a denial.
  if (decision.allowed === false && decision.reason === "class_missing" && classId && user.schoolId) {
    const row = await tx.class.findUnique({ where: { id: classId }, select: { schoolId: true } });
    if (row && row.schoolId !== user.schoolId) return { allowed: false, reason: "cross_school" };
  }
  return decision;
}
