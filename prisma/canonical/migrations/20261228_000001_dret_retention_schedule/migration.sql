-- Additive retention schedule. The owner applies this migration separately before activation.
-- DRET_ENABLED defaults off. The production plan registry is empty. Review runtime grants before activation.
-- Adds two tables, two enums, indexes, constraints and triggers, including
-- two guard triggers on the existing "Class" and "ScheduledWork" tables.
-- Existing rows and columns are unchanged. Reparenting a class or lesson with review records is refused.
-- CreateEnum
CREATE TYPE "RetentionComponent" AS ENUM ('RETENTION_REVIEW', 'TRANSFER_TASK', 'HOMEWORK', 'EXTENSION');

-- CreateEnum
CREATE TYPE "RetentionTimeliness" AS ENUM ('ON_TIME', 'LATE');

-- CreateTable
CREATE TABLE "RetentionScheduleItem" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "scheduledWorkId" TEXT NOT NULL,
    "contentId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "packageVersion" TEXT NOT NULL,
    "packageHash" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "objectiveId" TEXT NOT NULL,
    "component" "RetentionComponent" NOT NULL,
    "required" BOOLEAN NOT NULL,
    "policyId" TEXT NOT NULL,
    "delayDays" INTEGER NOT NULL,
    "anchorAt" TIMESTAMP(3) NOT NULL,
    "minDueDate" VARCHAR(10) NOT NULL,
    "completedEvidenceId" TEXT,
    "completedAt" TIMESTAMP(3),
    "excusedAt" TIMESTAMP(3),
    "excusedById" TEXT,
    "excuseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstDueOn" VARCHAR(10),
    "dueOnAtCompletion" VARCHAR(10),
    "lastGraceDayAtCompletion" VARCHAR(10),
    "timeliness" "RetentionTimeliness",

    CONSTRAINT "RetentionScheduleItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchoolClosure" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchoolClosure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RetentionScheduleItem_completedEvidenceId_key" ON "RetentionScheduleItem"("completedEvidenceId");

-- CreateIndex
CREATE INDEX "RetentionScheduleItem_schoolId_classId_objectiveId_idx" ON "RetentionScheduleItem"("schoolId", "classId", "objectiveId");

-- CreateIndex
CREATE INDEX "RetentionScheduleItem_studentId_objectiveId_idx" ON "RetentionScheduleItem"("studentId", "objectiveId");

-- CreateIndex (validator R3: the re-parent guards and parent FK checks look items up by these columns)
CREATE INDEX "RetentionScheduleItem_classId_idx" ON "RetentionScheduleItem"("classId");

-- CreateIndex
CREATE INDEX "RetentionScheduleItem_scheduledWorkId_idx" ON "RetentionScheduleItem"("scheduledWorkId");

-- CreateIndex
CREATE UNIQUE INDEX "RetentionScheduleItem_studentId_packageHash_taskId_objectiv_key" ON "RetentionScheduleItem"("studentId", "packageHash", "taskId", "objectiveId");

-- CreateIndex
CREATE UNIQUE INDEX "SchoolClosure_schoolId_date_key" ON "SchoolClosure"("schoolId", "date");

-- AddForeignKey
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_scheduledWorkId_fkey" FOREIGN KEY ("scheduledWorkId") REFERENCES "ScheduledWork"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_excusedById_fkey" FOREIGN KEY ("excusedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SchoolClosure" ADD CONSTRAINT "SchoolClosure_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SchoolClosure" ADD CONSTRAINT "SchoolClosure_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- D-RET invariants (completion and excuse are exclusive, attributed and well formed; policy minimum; extension optional).
-- Founder REVISE 2026-11-15: a stored local date must be a real calendar date (2026-02-30 is refused), not only YYYY-MM-DD shaped.
CREATE FUNCTION "retention_is_local_date"(v text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  -- the round trip only equals v for an exact, zero-padded YYYY-MM-DD that is a real date
  IF v IS NULL OR length(v) <> 10 THEN RETURN false; END IF;
  RETURN to_char(to_date(v, 'YYYY-MM-DD'), 'YYYY-MM-DD') = v;
EXCEPTION WHEN others THEN RETURN false;
END
$$;
-- The date CHECKs require the exact YYYY-MM-DD form AND a real calendar date (retention_is_local_date); the app checks too (isRealLocalDate).
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_done_or_excused_chk" CHECK (NOT ("completedAt" IS NOT NULL AND "excusedAt" IS NOT NULL));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_completion_evidence_chk" CHECK (("completedAt" IS NULL) = ("completedEvidenceId" IS NULL));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_excuse_complete_chk" CHECK (("excusedAt" IS NULL) = ("excusedById" IS NULL) AND ("excusedAt" IS NULL) = ("excuseReason" IS NULL));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_excuse_reason_chk" CHECK ("excuseReason" IS NULL OR length(btrim("excuseReason")) > 0);

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_delay_minimum_chk" CHECK ("delayDays" >= 7);

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_extension_optional_chk" CHECK (NOT ("component" = 'EXTENSION' AND "required"));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_min_due_date_chk" CHECK ("minDueDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "retention_is_local_date"("minDueDate"));

ALTER TABLE "SchoolClosure" ADD CONSTRAINT "SchoolClosure_date_chk" CHECK ("date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "retention_is_local_date"("date"));

-- Founder 2026-11-13 + CoS Q2: the original due day and the completion facts are preserved, never overwritten.
ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_first_due_on_chk" CHECK ("firstDueOn" IS NULL OR "firstDueOn" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "retention_is_local_date"("firstDueOn"));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_due_on_at_completion_chk" CHECK ("dueOnAtCompletion" IS NULL OR "dueOnAtCompletion" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "retention_is_local_date"("dueOnAtCompletion"));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_last_grace_at_completion_chk" CHECK ("lastGraceDayAtCompletion" IS NULL OR "lastGraceDayAtCompletion" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "retention_is_local_date"("lastGraceDayAtCompletion"));

ALTER TABLE "RetentionScheduleItem" ADD CONSTRAINT "RetentionScheduleItem_completion_frozen_together_chk" CHECK (("completedAt" IS NULL) = ("timeliness" IS NULL) AND ("completedAt" IS NULL) = ("dueOnAtCompletion" IS NULL) AND ("completedAt" IS NULL) = ("lastGraceDayAtCompletion" IS NULL));

-- Row trigger: tenant identity (school, student, class, scheduled work), anchor and identity facts never change; completion and excuse facts never change once set. db push does not create it; the
-- native suite applies it from this file.
CREATE FUNCTION "retention_item_preserve_facts"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."schoolId" IS DISTINCT FROM OLD."schoolId"
     OR NEW."studentId" IS DISTINCT FROM OLD."studentId"
     OR NEW."classId" IS DISTINCT FROM OLD."classId"
     OR NEW."scheduledWorkId" IS DISTINCT FROM OLD."scheduledWorkId"
     OR NEW."anchorAt" IS DISTINCT FROM OLD."anchorAt"
     OR NEW."minDueDate" IS DISTINCT FROM OLD."minDueDate"
     OR NEW."firstDueOn" IS DISTINCT FROM OLD."firstDueOn"
     OR NEW."contentId" IS DISTINCT FROM OLD."contentId"
     OR NEW."packageId" IS DISTINCT FROM OLD."packageId"
     OR NEW."packageVersion" IS DISTINCT FROM OLD."packageVersion"
     OR NEW."packageHash" IS DISTINCT FROM OLD."packageHash"
     OR NEW."taskId" IS DISTINCT FROM OLD."taskId"
     OR NEW."objectiveId" IS DISTINCT FROM OLD."objectiveId"
     OR NEW."component" IS DISTINCT FROM OLD."component"
     OR NEW."required" IS DISTINCT FROM OLD."required"
     OR NEW."policyId" IS DISTINCT FROM OLD."policyId"
     OR NEW."delayDays" IS DISTINCT FROM OLD."delayDays"
     OR (OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS DISTINCT FROM OLD."completedAt")
     OR (OLD."completedEvidenceId" IS NOT NULL AND NEW."completedEvidenceId" IS DISTINCT FROM OLD."completedEvidenceId")
     OR (OLD."dueOnAtCompletion" IS NOT NULL AND NEW."dueOnAtCompletion" IS DISTINCT FROM OLD."dueOnAtCompletion")
     OR (OLD."lastGraceDayAtCompletion" IS NOT NULL AND NEW."lastGraceDayAtCompletion" IS DISTINCT FROM OLD."lastGraceDayAtCompletion")
     OR (OLD."timeliness" IS NOT NULL AND NEW."timeliness" IS DISTINCT FROM OLD."timeliness")
     OR (OLD."excusedAt" IS NOT NULL AND NEW."excusedAt" IS DISTINCT FROM OLD."excusedAt")
     OR (OLD."excusedById" IS NOT NULL AND NEW."excusedById" IS DISTINCT FROM OLD."excusedById")
     OR (OLD."excuseReason" IS NOT NULL AND NEW."excuseReason" IS DISTINCT FROM OLD."excuseReason") THEN
    RAISE EXCEPTION 'retention_item_preserved_fact_changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "RetentionScheduleItem_preserve_facts" BEFORE UPDATE ON "RetentionScheduleItem" FOR EACH ROW EXECUTE FUNCTION "retention_item_preserve_facts"();

-- Founder REVISE 2026-11-15 (gate 3). Tenant consistency is enforced in the database, not only by FK existence. On insert:
-- the class belongs to the item's school, the scheduled work belongs to that class, the learner's account belongs to that
-- school and the learner is enrolled in the class. On every write: an excuse is attributed to a user of the same school.
CREATE FUNCTION "retention_item_tenant_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND (
       NOT EXISTS (SELECT 1 FROM "Class" c WHERE c."id" = NEW."classId" AND c."schoolId" = NEW."schoolId")
    OR NOT EXISTS (SELECT 1 FROM "ScheduledWork" w WHERE w."id" = NEW."scheduledWorkId" AND w."classId" = NEW."classId")
    OR NOT EXISTS (SELECT 1 FROM "Student" st JOIN "User" u ON u."id" = st."userId" WHERE st."id" = NEW."studentId" AND u."schoolId" = NEW."schoolId")
    OR NOT EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."studentId" = NEW."studentId" AND e."classId" = NEW."classId")) THEN
    RAISE EXCEPTION 'retention_item_tenant_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."excusedById" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."id" = NEW."excusedById" AND x."schoolId" = NEW."schoolId") THEN
    RAISE EXCEPTION 'retention_item_excuser_school_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  -- Atlas R3 return ("stay as history" at the write boundary): an open record of a learner who left the class is never
  -- excused or completed afterwards, whichever path writes it.
  IF TG_OP = 'UPDATE' AND ((NEW."excusedAt" IS NOT NULL AND OLD."excusedAt" IS NULL) OR (NEW."completedAt" IS NOT NULL AND OLD."completedAt" IS NULL))
     AND NOT EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."studentId" = NEW."studentId" AND e."classId" = NEW."classId") THEN
    RAISE EXCEPTION 'retention_item_learner_left_class' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "RetentionScheduleItem_tenant_guard" BEFORE INSERT OR UPDATE ON "RetentionScheduleItem" FOR EACH ROW EXECUTE FUNCTION "retention_item_tenant_guard"();

-- Official closure dates are never silently changed: a closure row is immutable; a correction is an explicit, audited
-- remove (basis CLOSURE_CORRECTION) + create through lib/retention/closures.ts. Its creator belongs to the same school.
CREATE FUNCTION "school_closure_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."createdById" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = NEW."createdById" AND u."schoolId" = NEW."schoolId") THEN
    RAISE EXCEPTION 'school_closure_creator_school_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "SchoolClosure_guard" BEFORE INSERT ON "SchoolClosure" FOR EACH ROW EXECUTE FUNCTION "school_closure_guard"();

CREATE FUNCTION "school_closure_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'school_closure_immutable' USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "SchoolClosure_immutable" BEFORE UPDATE ON "SchoolClosure" FOR EACH ROW EXECUTE FUNCTION "school_closure_immutable"();

-- Controlled removal: a retention item or closure is deleted only with an explicit, transaction-local basis
-- (SELECT set_config('liberialearn.retention_delete_basis', '<BASIS>', true)): DEMO_RESET (synthetic demo schools),
-- LAWFUL_ERASURE (audited learner-data erasure, lib/retention/removal.ts), CLOSURE_CORRECTION (closures only, audited).
CREATE FUNCTION "retention_require_delete_basis"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  basis text := current_setting('liberialearn.retention_delete_basis', true);
  audited boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'RetentionScheduleItem' AND basis = 'LAWFUL_ERASURE' THEN
    -- an ADMIN of the learner's school recorded this erasure for this learner in this transaction
    SELECT EXISTS (SELECT 1 FROM "AuditLog" a JOIN "User" u ON u."id" = a."userId"
      WHERE a.xmin = xid(pg_current_xact_id()) AND a."action" = 'retention.learner_data.erased'
        AND a."resourceId" = OLD."studentId" AND a."schoolId" = OLD."schoolId"
        AND u."role"::text = 'ADMIN' AND u."schoolId" = OLD."schoolId") INTO audited;
  ELSIF TG_TABLE_NAME = 'SchoolClosure' AND basis = 'CLOSURE_CORRECTION' THEN
    -- an ADMIN of the closure's school recorded removing this closure in this transaction
    SELECT EXISTS (SELECT 1 FROM "AuditLog" a JOIN "User" u ON u."id" = a."userId"
      WHERE a.xmin = xid(pg_current_xact_id()) AND a."action" = 'retention.closure.removed'
        AND a."resourceId" = OLD."id" AND a."schoolId" = OLD."schoolId"
        AND u."role"::text = 'ADMIN' AND u."schoolId" = OLD."schoolId") INTO audited;
  ELSIF basis = 'DEMO_RESET' THEN
    -- a platform administrator recorded a demo reset of this school in this transaction
    SELECT EXISTS (SELECT 1 FROM "AuditLog" a JOIN "User" u ON u."id" = a."userId"
      WHERE a.xmin = xid(pg_current_xact_id()) AND a."action" = 'demo.reset.retention'
        AND a."resourceId" = OLD."schoolId" AND a."schoolId" = OLD."schoolId"
        AND u."isPlatformAdmin" = true) INTO audited;
  END IF;
  IF audited THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'retention_delete_requires_audited_authority' USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "RetentionScheduleItem_delete_basis" BEFORE DELETE ON "RetentionScheduleItem" FOR EACH ROW EXECUTE FUNCTION "retention_require_delete_basis"();

CREATE TRIGGER "SchoolClosure_delete_basis" BEFORE DELETE ON "SchoolClosure" FOR EACH ROW EXECUTE FUNCTION "retention_require_delete_basis"();

-- Migration-validator P1-a (2026-11-15): TRUNCATE fires no row trigger, so the delete basis above could be bypassed.
-- Refuse TRUNCATE at statement level on both tables (this also fires for a cascaded TRUNCATE "School" CASCADE).
CREATE FUNCTION "retention_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'retention_truncate_refused' USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "RetentionScheduleItem_no_truncate" BEFORE TRUNCATE ON "RetentionScheduleItem" FOR EACH STATEMENT EXECUTE FUNCTION "retention_refuse_truncate"();

CREATE TRIGGER "SchoolClosure_no_truncate" BEFORE TRUNCATE ON "SchoolClosure" FOR EACH STATEMENT EXECUTE FUNCTION "retention_refuse_truncate"();

-- Migration-validator P1-b (2026-11-15): the completion evidence is a related identity too. At commit (deferred: the writer
-- claims the item before inserting the evidence in the same transaction) it must be an existing LearningEvent of the same
-- learner and school.
CREATE FUNCTION "retention_item_evidence_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."completedEvidenceId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "LearningEvent" ev
       WHERE ev."id" = NEW."completedEvidenceId" AND ev."studentId" = NEW."studentId" AND ev."schoolId" = NEW."schoolId") THEN
    RAISE EXCEPTION 'retention_item_evidence_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "RetentionScheduleItem_evidence_guard" AFTER INSERT OR UPDATE ON "RetentionScheduleItem" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "retention_item_evidence_guard"();

-- Founder gate-3 R2 finding 3 (decision 2026-11-16, "stay as history"): review records stay attributed to their original
-- class and school. A Class cannot move to another school, and ScheduledWork cannot move to another class, while review
-- records reference them (which would silently misattribute them). Guard triggers only: no column or data changes.
-- These two guards run on ordinary saves of existing tables, also by roles that may not read the review records.
-- They look with the owner's rights, so such a save is neither refused nor let past a linked record.
CREATE FUNCTION "retention_class_reparent_guard"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."schoolId" IS DISTINCT FROM OLD."schoolId" AND EXISTS (SELECT 1 FROM "RetentionScheduleItem" r WHERE r."classId" = OLD."id") THEN
    RAISE EXCEPTION 'retention_class_reparent_refused' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Class_retention_reparent_guard" BEFORE UPDATE OF "schoolId" ON "Class" FOR EACH ROW EXECUTE FUNCTION "retention_class_reparent_guard"();

CREATE FUNCTION "retention_work_reparent_guard"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."classId" IS DISTINCT FROM OLD."classId" AND EXISTS (SELECT 1 FROM "RetentionScheduleItem" r WHERE r."scheduledWorkId" = OLD."id") THEN
    RAISE EXCEPTION 'retention_work_reparent_refused' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ScheduledWork_retention_reparent_guard" BEFORE UPDATE OF "classId" ON "ScheduledWork" FOR EACH ROW EXECUTE FUNCTION "retention_work_reparent_guard"();

-- Server-only access, including on installations with default browser grants.
ALTER TABLE "RetentionScheduleItem" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "RetentionScheduleItem" FROM PUBLIC, anon, authenticated;
ALTER TABLE "SchoolClosure" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "SchoolClosure" FROM PUBLIC, anon, authenticated;
