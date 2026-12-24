/**
 * Test-only: the locked authority reads a write transaction now performs (Atlas P1 on the official-grade route), answered
 * from the same sources a suite already uses for its global-client mocks, so each suite's scenarios stay unchanged.
 *  - SELECT ... FROM "User" WHERE "id" = ? FOR SHARE                         -> the current account row
 *  - SELECT "schoolId","teacherId" FROM "Class" WHERE "id"=? AND "schoolId"=? FOR SHARE (authorizeClassAccessWithClient)
 *  - SELECT "subject" FROM "TeacherAssignment" WHERE "schoolId"=? AND "teacherId"=? AND "classId"=? FOR SHARE
 * plus the unlocked classification fallbacks (class.findUnique, teacherAssignment.findMany) on the same client.
 */
type Where = Record<string, unknown>;
type Sources = {
  user: () => unknown | Promise<unknown>;
  cls: (args: { where: { id: string } }) => unknown | Promise<unknown>;
  assignments: (args: { where: Where }) => unknown[] | Promise<unknown[]>;
};
const sqlOf = (q: unknown) => (Array.isArray(q) ? (q as string[]).join("?") : String((q as { sql?: string })?.sql ?? q));
const valuesOf = (q: unknown, rest: unknown[]) => (Array.isArray(q) ? rest : ((q as { values?: unknown[] })?.values ?? []));

export function lockedAuthorityReads(src: Sources) {
  return {
    $queryRaw: async (q: unknown, ...rest: unknown[]) => {
      const sql = sqlOf(q), values = valuesOf(q, rest);
      if (/FROM "User"/.test(sql)) {
        const u = (await src.user()) as { id: string; role: string; schoolId?: string | null } | null;
        return u ? [{ id: u.id, role: u.role, schoolId: u.schoolId ?? null }] : [];
      }
      if (/FROM "Class"/.test(sql)) {
        const c = (await src.cls({ where: { id: String(values[0]) } })) as { schoolId: string | null; teacherId: string | null } | null;
        return c && c.schoolId === values[1] ? [{ schoolId: c.schoolId, teacherId: c.teacherId }] : [];
      }
      if (/FROM "TeacherAssignment"/.test(sql)) {
        const rows = await src.assignments({ where: { schoolId: values[0], teacherId: values[1], classId: values[2] } });
        return (rows as { subject: unknown }[]).map((r) => ({ subject: r.subject }));
      }
      return [];
    },
    class: { findUnique: async (args: { where: { id: string } }) => src.cls(args) },
    teacherAssignment: { findMany: async (args: { where: Where }) => src.assignments(args) },
  };
}
