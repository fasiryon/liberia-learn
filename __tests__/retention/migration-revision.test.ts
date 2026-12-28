/**
 * Founder gate-3 REVISE (2026-11-15) of the D-RET migration (unapplied anywhere but disposable databases, revised in
 * place). Static requirements on the exact SQL and Prisma schema; the database behaviour is proven by
 * __tests__/retention/migration-guards.int.test.ts (native) and the disposable migrate-deploy rehearsal.
 *  1. tenant identity (schoolId, studentId, classId, scheduledWorkId) can never be reassigned; their FKs do not cascade updates
 *  3. cross-school consistency of every related identity is enforced in the database on insert (not only FK existence)
 *  4. SchoolClosure rows are immutable; corrections are an explicit, audited remove + create
 *  5. deleting a retention item or a closure requires an explicit transaction-local basis (no silent removal)
 *  6. every stored calendar date must be a real date (not only YYYY-MM-DD shaped)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("prisma/canonical/migrations/20261228_000001_dret_retention_schedule/migration.sql", "utf8");
const schema = readFileSync("prisma/schema.prisma", "utf8");
const fn = (name: string) => {
  const start = sql.indexOf(`CREATE FUNCTION "${name}"`);
  return start < 0 ? "" : sql.slice(start, sql.indexOf("$$;", start));
};
const model = (name: string) => schema.slice(schema.indexOf(`model ${name} {`), schema.indexOf("}", schema.indexOf(`model ${name} {`)));

describe("D-RET migration revision (founder REVISE 2026-11-15)", () => {
  it("1. the preserve-facts trigger freezes the four tenant identity fields", () => {
    const body = fn("retention_item_preserve_facts");
    for (const field of ["schoolId", "studentId", "classId", "scheduledWorkId"]) {
      expect(body, field).toContain(`NEW."${field}" IS DISTINCT FROM OLD."${field}"`);
    }
  });

  it("1. identity FKs restrict updates in SQL and in the Prisma schema (no cascade into a frozen field)", () => {
    for (const fk of ["schoolId", "studentId", "classId", "scheduledWorkId", "excusedById"]) {
      expect(sql, fk).toMatch(new RegExp(`"RetentionScheduleItem_${fk}_fkey" FOREIGN KEY \\("${fk}"\\)[^;]*ON UPDATE RESTRICT;`));
    }
    const m = model("RetentionScheduleItem");
    expect(m.match(/onUpdate: Restrict/g)?.length).toBe(5);
  });

  it("3. an insert/update tenant guard checks class, scheduled work, student school + enrolment, and the excuser", () => {
    const body = fn("retention_item_tenant_guard");
    expect(body).toMatch(/FROM "Class"[\s\S]*"schoolId" = NEW\."schoolId"/);
    expect(body).toMatch(/FROM "ScheduledWork"[\s\S]*"classId" = NEW\."classId"/);
    expect(body).toMatch(/FROM "Student"[\s\S]*JOIN "User"[\s\S]*"schoolId" = NEW\."schoolId"/);
    expect(body).toMatch(/FROM "Enrollment"[\s\S]*"classId" = NEW\."classId"/);
    expect(body).toMatch(/"excusedById"/);
    expect(sql).toMatch(/CREATE TRIGGER "RetentionScheduleItem_tenant_guard" BEFORE INSERT OR UPDATE ON "RetentionScheduleItem"/);
  });

  it("4. SchoolClosure rows are immutable and the creator must belong to the same school", () => {
    expect(sql).toMatch(/CREATE TRIGGER "SchoolClosure_immutable" BEFORE UPDATE ON "SchoolClosure"/);
    expect(fn("school_closure_guard")).toMatch(/"createdById"[\s\S]*"schoolId" = NEW\."schoolId"/);
    expect(sql).toMatch(/CREATE TRIGGER "SchoolClosure_guard" BEFORE INSERT ON "SchoolClosure"/);
  });

  it("5. deleting an item or a closure requires an explicit transaction-local basis", () => {
    const body = fn("retention_require_delete_basis");
    expect(body).toContain("current_setting('liberialearn.retention_delete_basis', true)");
    for (const basis of ["DEMO_RESET", "LAWFUL_ERASURE", "CLOSURE_CORRECTION"]) expect(body).toContain(basis);
    expect(sql).toMatch(/CREATE TRIGGER "RetentionScheduleItem_delete_basis" BEFORE DELETE ON "RetentionScheduleItem"/);
    expect(sql).toMatch(/CREATE TRIGGER "SchoolClosure_delete_basis" BEFORE DELETE ON "SchoolClosure"/);
  });

  it("6. every date CHECK uses a real-date validator", () => {
    expect(fn("retention_is_local_date")).toMatch(/IMMUTABLE/);
    for (const name of ["RetentionScheduleItem_min_due_date_chk", "SchoolClosure_date_chk", "RetentionScheduleItem_first_due_on_chk",
      "RetentionScheduleItem_due_on_at_completion_chk", "RetentionScheduleItem_last_grace_at_completion_chk"]) {
      expect(sql, name).toMatch(new RegExp(`"${name}" CHECK \\([^;]*"retention_is_local_date"\\(`));
    }
  });

  it("validator P1-a: TRUNCATE (incl. a cascaded TRUNCATE) is refused on both tables, statement-level", () => {
    expect(sql).toMatch(/CREATE TRIGGER "RetentionScheduleItem_no_truncate" BEFORE TRUNCATE ON "RetentionScheduleItem" FOR EACH STATEMENT/);
    expect(sql).toMatch(/CREATE TRIGGER "SchoolClosure_no_truncate" BEFORE TRUNCATE ON "SchoolClosure" FOR EACH STATEMENT/);
  });

  it("validator P1-b: completion evidence must be the same learner's and school's LearningEvent, checked at commit", () => {
    expect(sql).toMatch(/CREATE CONSTRAINT TRIGGER "RetentionScheduleItem_evidence_guard" AFTER INSERT OR UPDATE ON "RetentionScheduleItem" DEFERRABLE INITIALLY DEFERRED/);
    const body = fn("retention_item_evidence_guard");
    expect(body).toMatch(/FROM "LearningEvent"[\s\S]*"studentId" = NEW\."studentId"[\s\S]*"schoolId" = NEW\."schoolId"/);
  });

  it("founder gate-3 R2 finding 1: the record id and createdAt are frozen too", () => {
    const body = fn("retention_item_preserve_facts");
    for (const field of ["id", "createdAt"]) expect(body, field).toContain(`NEW."${field}" IS DISTINCT FROM OLD."${field}"`);
  });

  it("founder gate-3 R2 finding 2: a delete needs a same-transaction AuditLog row by an authorized user, not just the setting", () => {
    const body = fn("retention_require_delete_basis");
    expect(body).toContain('FROM "AuditLog"');
    expect(body).toMatch(/xmin = xid\(pg_current_xact_id\(\)\)/);
    expect(body).toMatch(/"isPlatformAdmin"/);
    expect(body).toMatch(/role[^;]*'ADMIN'/);
  });

  it("founder gate-3 R2 finding 3: a class cannot move school, nor scheduled work class, while review records reference them", () => {
    expect(sql).toMatch(/CREATE TRIGGER "Class_retention_reparent_guard" BEFORE UPDATE OF "schoolId" ON "Class"/);
    expect(sql).toMatch(/CREATE TRIGGER "ScheduledWork_retention_reparent_guard" BEFORE UPDATE OF "classId" ON "ScheduledWork"/);
    // Both run on ordinary saves by any role, so they look with the owner's rights and a fixed search path.
    for (const name of ["retention_class_reparent_guard", "retention_work_reparent_guard"]) expect(fn(name), name).toContain("SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp");
  });

  it("validator R3 P2: indexes lead with classId and scheduledWorkId (re-parent guards and parent FK checks do not scan)", () => {
    expect(sql).toMatch(/CREATE INDEX "RetentionScheduleItem_classId_idx" ON "RetentionScheduleItem"\("classId"\)/);
    expect(sql).toMatch(/CREATE INDEX "RetentionScheduleItem_scheduledWorkId_idx" ON "RetentionScheduleItem"\("scheduledWorkId"\)/);
    const m = model("RetentionScheduleItem");
    expect(m).toContain("@@index([classId])");
    expect(m).toContain("@@index([scheduledWorkId])");
  });

  it("validator R3 P2: the migration header states that two existing tables gain guard triggers", () => {
    expect(sql.slice(0, 1200)).toMatch(/guard triggers on the existing "Class" and "ScheduledWork" tables/);
  });
});
