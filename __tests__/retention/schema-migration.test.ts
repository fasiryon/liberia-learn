/**
 * D-RET persistence (spec T1-D-RET-SPEC-20261113 §1, CoS gate 6): two NEW models and one additive migration.
 * Guard triggers on Class and ScheduledWork supplement the new types, tables, indexes, foreign keys
 * and CHECKs. Back-relation fields on existing Prisma models are virtual (no column) and are allowed.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const schema = readFileSync("prisma/schema.prisma", "utf8");
const MIGRATION_DIR = "prisma/canonical/migrations/20261228_000001_dret_retention_schedule";
const sql = () => readFileSync(`${MIGRATION_DIR}/migration.sql`, "utf8");
const block = (kind: "model" | "enum", name: string) => {
  const m = schema.match(new RegExp(`^${kind} ${name} \\{([\\s\\S]*?)^\\}`, "m"));
  if (!m) throw new Error(`missing ${kind} ${name}`);
  return m[1];
};

describe("schema: RetentionScheduleItem and SchoolClosure", () => {
  it("RetentionScheduleItem carries the spec fields, the policy id, a local due date and is idempotent per learner x task x objective", () => {
    const m = block("model", "RetentionScheduleItem");
    for (const field of ["schoolId", "studentId", "classId", "scheduledWorkId", "contentId", "packageId", "packageVersion", "packageHash",
      "taskId", "objectiveId", "component", "required", "policyId", "delayDays", "anchorAt", "minDueDate", "completedEvidenceId",
      "completedAt", "excusedAt", "excusedById", "excuseReason", "createdAt", "firstDueOn",
      "dueOnAtCompletion", "lastGraceDayAtCompletion", "timeliness"]) expect(m, field).toMatch(new RegExp(`^\\s+${field}\\s`, "m"));
    expect(m).toMatch(/minDueDate\s+String\s+@db\.VarChar\(10\)/);
    expect(m).toMatch(/completedEvidenceId\s+String\?\s+@unique/);
    expect(m).toContain("@@unique([studentId, packageHash, taskId, objectiveId])");
    expect(m).toContain("@@index([schoolId, classId, objectiveId])");
    expect(m).toContain("@@index([studentId, objectiveId])");
    expect(block("enum", "RetentionComponent").split(/\s+/).filter(Boolean)).toEqual(["RETENTION_REVIEW", "TRANSFER_TASK", "HOMEWORK", "EXTENSION"]);
  });
  it("SchoolClosure is one row per school per local date, with a reason", () => {
    const m = block("model", "SchoolClosure");
    expect(m).toMatch(/date\s+String\s+@db\.VarChar\(10\)/);
    expect(m).toMatch(/reason\s+String\s/);
    expect(m).toContain("@@unique([schoolId, date])");
  });
});

describe("migration: additive only", () => {
  it("is the only D-RET migration and creates only new objects", () => {
    expect(readdirSync("prisma/canonical/migrations").filter((d) => d.includes("dret"))).toEqual(["20261228_000001_dret_retention_schedule"]);
    expect(readdirSync("prisma/migrations").filter((d) => d.includes("dret") && existsSync(`prisma/migrations/${d}/migration.sql`))).toEqual([]);
    for (const table of ["RetentionScheduleItem", "SchoolClosure"]) {
      expect(sql()).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      expect(sql()).toContain(`REVOKE ALL ON TABLE "${table}" FROM PUBLIC, anon, authenticated;`);
    }
    // Dollar-quoted function bodies are collapsed first (their own statements are checked by the preservation test).
    const statements = sql().replace(/--.*$/gm, "").replace(/\$\$[\s\S]*?\$\$/g, "$$BODY$$").split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements.length).toBeGreaterThan(0);
    for (const s of statements) {
      // Foreign-key referential actions (ON DELETE / ON UPDATE ...) and the trigger timing (BEFORE UPDATE ON) are not DML.
      const dml = s.replace(/\bON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|NO ACTION)\b/g, "").replace(/\b(BEFORE|AFTER) (INSERT OR UPDATE|UPDATE|DELETE|INSERT|TRUNCATE) ON "(RetentionScheduleItem|SchoolClosure)"/, "")
        // founder gate-3 R2: guard-only triggers on two existing tables (no column or data change)
        .replace(/\bBEFORE UPDATE OF "(schoolId|classId)" ON "(Class|ScheduledWork)"/, "");
      expect(dml, s).not.toMatch(/\b(DROP|TRUNCATE|DELETE|UPDATE|RENAME|ALTER COLUMN)\b/i);
      expect(s, s).toMatch(/^(ALTER TABLE "(RetentionScheduleItem|SchoolClosure)" ENABLE ROW LEVEL SECURITY$|REVOKE ALL ON TABLE "(RetentionScheduleItem|SchoolClosure)" FROM PUBLIC, anon, authenticated$|CREATE TYPE "Retention(Component|Timeliness)"|CREATE TABLE "(RetentionScheduleItem|SchoolClosure)"|CREATE (UNIQUE )?INDEX "[A-Za-z_]+" ON "(RetentionScheduleItem|SchoolClosure)"|ALTER TABLE "(RetentionScheduleItem|SchoolClosure)" ADD CONSTRAINT|CREATE FUNCTION "(retention_item_preserve_facts|retention_item_tenant_guard|school_closure_guard|school_closure_immutable|retention_require_delete_basis|retention_refuse_truncate|retention_item_evidence_guard|retention_class_reparent_guard|retention_work_reparent_guard)"\(\)|CREATE TRIGGER "(Class_retention_reparent_guard|ScheduledWork_retention_reparent_guard)" BEFORE UPDATE OF "(schoolId|classId)" ON "(Class|ScheduledWork)"|CREATE FUNCTION "retention_is_local_date"\(v text\)|CREATE TRIGGER "(RetentionScheduleItem_preserve_facts|RetentionScheduleItem_tenant_guard|SchoolClosure_guard|SchoolClosure_immutable|RetentionScheduleItem_delete_basis|SchoolClosure_delete_basis|RetentionScheduleItem_no_truncate|SchoolClosure_no_truncate)"|CREATE CONSTRAINT TRIGGER "RetentionScheduleItem_evidence_guard")/);
    }
  });
  it("enforces the invariants in the database: done and excused are exclusive, an excuse is complete, dates are well formed, extension is optional", () => {
    const s = sql();
    expect(s).toMatch(/CHECK \(NOT \("completedAt" IS NOT NULL AND "excusedAt" IS NOT NULL\)\)/);
    expect(s).toMatch(/CHECK \(\("completedAt" IS NULL\) = \("completedEvidenceId" IS NULL\)\)/);
    expect(s).toMatch(/CHECK \(\("excusedAt" IS NULL\) = \("excusedById" IS NULL\) AND \("excusedAt" IS NULL\) = \("excuseReason" IS NULL\)\)/);
    expect(s).toMatch(/CHECK \("excuseReason" IS NULL OR length\(btrim\("excuseReason"\)\) > 0\)/);
    expect(s).toMatch(/CHECK \("delayDays" >= 7\)/);
    expect(s).toMatch(/CHECK \(NOT \("component" = 'EXTENSION' AND "required"\)\)/);
    expect(s.match(/~ '\^\[0-9\]\{4\}-\[0-9\]\{2\}-\[0-9\]\{2\}\$'/g)?.length).toBe(5);
    expect(s).toContain("The owner applies this migration separately before activation.");
    expect(s).toContain("DRET_ENABLED defaults off.");
  });
  it("founder 2026-11-13: preserves the original due date and the actual completion time (never overwritten)", () => {
    const s = sql();
    expect(s).toMatch(/"firstDueOn" VARCHAR\(10\)/);
    expect(s).toMatch(/CHECK \("firstDueOn" IS NULL OR "firstDueOn" ~ /);
    const fn = s.slice(s.indexOf('CREATE FUNCTION "retention_item_preserve_facts"'));
    for (const col of ["anchorAt", "minDueDate", "firstDueOn"]) expect(fn, col).toContain(`NEW."${col}" IS DISTINCT FROM OLD."${col}"`);
    // CoS Q2: timeliness is frozen at completion; once set, none of the completion facts may change.
    for (const col of ["completedAt", "completedEvidenceId", "dueOnAtCompletion", "lastGraceDayAtCompletion", "timeliness"])
      expect(fn, col).toContain(`OLD."${col}" IS NOT NULL AND NEW."${col}" IS DISTINCT FROM OLD."${col}"`);
    // Migration-validator P2-1: an excuse is preserved too (who, when, why), and the item's identity never drifts.
    for (const col of ["excusedAt", "excusedById", "excuseReason"])
      expect(fn, col).toContain(`OLD."${col}" IS NOT NULL AND NEW."${col}" IS DISTINCT FROM OLD."${col}"`);
    for (const col of ["contentId", "packageId", "packageVersion", "packageHash", "taskId", "objectiveId", "component", "required", "policyId", "delayDays"])
      expect(fn, col).toContain(`NEW."${col}" IS DISTINCT FROM OLD."${col}"`);
    expect(s).toMatch(/CREATE TYPE "RetentionTimeliness" AS ENUM \('ON_TIME', 'LATE'\)/);
    expect(s).toMatch(/CHECK \(\("completedAt" IS NULL\) = \("timeliness" IS NULL\) AND \("completedAt" IS NULL\) = \("dueOnAtCompletion" IS NULL\) AND \("completedAt" IS NULL\) = \("lastGraceDayAtCompletion" IS NULL\)\)/);
    expect(s).toMatch(/CREATE TRIGGER "RetentionScheduleItem_preserve_facts" BEFORE UPDATE ON "RetentionScheduleItem" FOR EACH ROW EXECUTE FUNCTION "retention_item_preserve_facts"\(\)/);
  });
});
