/**
 * Seeds the two-school demonstration world into a DISPOSABLE synthetic database only (reuses the school-day guard:
 * disposable CI Postgres or a validated synthetic preview target; the database identity is re-checked in-session).
 * Idempotent; every account through the P1-A reconciler (disabled preserved, conflicts refused, authority never granted).
 * Structure (schools, classes, assignments, enrolments) is created, never used to reactivate a suspended school.
 */
import { PrismaClient } from "@prisma/client";
import { preflightDemoScope, reconcileDemoAccount, DemoIdentityConflictError } from "../../lib/demo/demoAccountReconciler";
import { CURRENT_POLICY_VERSION, DATA_POLICY_KEY } from "../../lib/policy/policyVersion";
import { admittedSchooldayCatalog, resolveScheduledLessons, type AdmittedEntry } from "../../lib/curriculum/v4/admittedCatalog";
import { LEARNING_PREVIEW_POLICY_KEY, PILOT_RELEASE_APPROVAL_KEY, pilotApprovalBinding, previewPolicySchema } from "../../lib/curriculum/v4/learningPreview";
import { rotationFor, timetableRows } from "./demo-world-timetable";
import { SCHOOL_ROTATION_POLICY_KEY, schoolRotationConfigSchema } from "../../lib/timetable/schoolRotation";
import {
  DEMO_WORLD_CLASSES, DEMO_WORLD_CLASS_SPECS, DEMO_WORLD_ROTATION_ANCHOR, DEMO_WORLD_MARKER, DEMO_WORLD_SCHOOL_CONFIG, scheduleModelOf, DEMO_WORLD_CONTROL_STUDENTS, DEMO_WORLD_PEOPLE, DEMO_WORLD_PERSONAS, DEMO_WORLD_SCHOOLS,
  DEMO_WORLD_USERS, GRADE_SUBJECTS, demoWorldAccountSpecs, demoWorldCredentials, schoolIdOf, syntheticSeedTarget,
} from "./demo-world-contract";

export async function seedDemoWorld(db: PrismaClient, now = new Date(), env: NodeJS.ProcessEnv = process.env,
  catalog: readonly AdmittedEntry[] = admittedSchooldayCatalog()) {
  const target = syntheticSeedTarget(env);
  const identity = await db.$queryRaw<Array<{ database: string; username: string }>>`SELECT current_database() AS database, current_user AS username`;
  if (identity.length !== 1 || identity[0].database !== target.database || identity[0].username !== target.username) throw Error("demo_world_database_identity_mismatch");
  const specs = demoWorldAccountSpecs(demoWorldCredentials(env), now);
  await preflightDemoScope(db, specs, new Set(specs.map((s) => s.email)));

  for (const [key, id] of Object.entries(DEMO_WORLD_SCHOOLS))
    await db.school.upsert({ where: { id }, create: { id, name: `${DEMO_WORLD_MARKER} School ${key}`, status: "ACTIVE" }, update: {} });

  const states: Record<string, string> = {};
  for (const spec of specs) {
    const result = await db.$transaction((tx) => reconcileDemoAccount(tx, spec));
    const expected = Object.values(DEMO_WORLD_USERS).find((u) => u.email === spec.email)!.id;
    if (result.id !== expected) throw new DemoIdentityConflictError("Demo world refused: a demo email belongs to a different account id.");
    states[spec.email] = result.state;
  }
  for (const p of DEMO_WORLD_PEOPLE) {
    const { id } = DEMO_WORLD_USERS[p.key], schoolId = schoolIdOf(p.school);
    // Disposable onboarding fixtures, explicitly not evidence of a real person's consent.
    await db.dataPolicyAcceptance.upsert({ where: { id: `${id}-synthetic-consent` }, update: {},
      create: { id: `${id}-synthetic-consent`, userId: id, schoolId, policyKey: DATA_POLICY_KEY, policyVersion: CURRENT_POLICY_VERSION,
        source: DEMO_WORLD_MARKER, metadata: { syntheticTestOnly: true, notRealConsent: true } } });
  }
  for (const c of DEMO_WORLD_CLASS_SPECS) {
    const teacherId = DEMO_WORLD_USERS[c.teacher].id, schoolId = DEMO_WORLD_SCHOOLS[c.school], classId = DEMO_WORLD_CLASSES[c.classKey];
    await db.teacherProfile.upsert({ where: { userId: teacherId }, update: {},
      create: { id: `${teacherId}-profile`, userId: teacherId, schoolId, fullName: DEMO_WORLD_MARKER, gradesTaught: [],
        subjectsTaught: [...GRADE_SUBJECTS[c.grade]], isOnboarded: true, onboardedAt: now, updatedAt: now } });
    await db.class.upsert({ where: { id: classId }, update: {},
      create: { id: classId, schoolId, teacherId, name: `${DEMO_WORLD_MARKER} Grade ${c.grade}`, subject: "MATH", gradeLevel: c.grade } });
    for (const subject of GRADE_SUBJECTS[c.grade])
      await db.teacherAssignment.upsert({ where: { schoolId_teacherId_classId_subject: { schoolId, teacherId, classId, subject } }, update: {},
        create: { schoolId, teacherId, classId, subject, isPrimary: subject === "MATH" } });
  }
  for (const p of [...DEMO_WORLD_PERSONAS, ...DEMO_WORLD_CONTROL_STUDENTS]) { // controls: enrolled, never in a policy
    const userId = DEMO_WORLD_USERS[p.key].id, classId = DEMO_WORLD_CLASSES[p.classKey];
    await db.student.upsert({ where: { id: p.studentId }, update: {}, create: { id: p.studentId, userId, currentGrade: p.grade } });
    await db.enrollment.upsert({ where: { studentId_classId: { studentId: p.studentId, classId } }, update: {}, create: { studentId: p.studentId, classId } });
  }
  const guardianId = DEMO_WORLD_USERS.guardian1A.id, ward = DEMO_WORLD_PERSONAS.find((p) => p.personaId === "1A")!.studentId;
  await db.studentGuardian.upsert({ where: { studentId_guardianId: { studentId: ward, guardianId } }, update: {},
    create: { studentId: ward, guardianId, relation: "Parent (synthetic)" } });
  // Timetables under each SCHOOL's model (A: TRADITIONAL_45, B: BLOCK_90) and per-school preview admission (each
  // school its own tenant policy). Content comes ONLY from the admitted catalog, by course identity and matching
  // instructional length; anything else stays unbound and the day shows "No approved lesson for this period yet".
  const authority = DEMO_WORLD_USERS.platform.id, dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const REVIEWS = Object.fromEntries(["content", "rights", "access", "accessibility", "safety", "runtime", "releaseAuthorization"].map((k) => [k, DEMO_WORLD_MARKER]));
  for (const school of ["A", "B"] as const) {
    const schoolId = DEMO_WORLD_SCHOOLS[school], classes = DEMO_WORLD_CLASS_SPECS.filter((c) => c.school === school);
    const bound = new Map<string, { classId: string; timetableId: string; subject: string }[]>();
    for (const c of classes) {
      const classId = DEMO_WORLD_CLASSES[c.classKey], teacherId = DEMO_WORLD_USERS[c.teacher].id;
      for (const row of timetableRows(classId, c.grade, scheduleModelOf(c.school))) {
        await db.timetable.upsert({ where: { id: row.id },
          create: { id: row.id, schoolId, classId, teacherId, subject: row.subject, dayOfWeek: row.dayOfWeek, periodLabel: row.periodLabel,
            startTime: row.startTime, endTime: row.endTime, room: `${row.label} (${DEMO_WORLD_MARKER})` },
          update: { subject: row.subject, startTime: row.startTime, endTime: row.endTime, room: `${row.label} (${DEMO_WORLD_MARKER})` } });
        // First in curriculum progression; teachers pace later lessons through the existing per-period assignment.
        const selection = row.pending ? undefined : resolveScheduledLessons(catalog, { grade: row.grade, courseId: row.courseId, minutes: row.minutes })[0]?.selection;
        if (selection) bound.set(selection, [...(bound.get(selection) ?? []), { classId, timetableId: row.id, subject: row.subject }]);
      }
    }
    const classIds = classes.map((c) => DEMO_WORLD_CLASSES[c.classKey]);
    // Rows from an earlier model of THIS fixture's own classes are removed (never another fixture's rows).
    const expected = classes.flatMap((c) => timetableRows(DEMO_WORLD_CLASSES[c.classKey], c.grade, scheduleModelOf(c.school)).map((r) => r.id));
    await db.timetable.deleteMany({ where: { schoolId, classId: { in: classIds }, id: { notIn: expected } } });
    const rotations = scheduleModelOf(school) === "BLOCK_90"
      ? classes.map((c) => rotationFor(`${schoolId}-g${c.grade}-rotation`, [DEMO_WORLD_CLASSES[c.classKey]], c.grade, DEMO_WORLD_ROTATION_ANCHOR))
      : [];
    const lessons = [...bound.entries()].map(([selection, timetable], n) => ({ selection,
      packageHash: catalog.find((e) => e.selection === selection)!.packageHash, revokedAt: null,
      approvalRecordId: `${schoolId}-approval-${n + 1}`, classIds: [...new Set(timetable.map((t) => t.classId))], timetable, reviews: REVIEWS }));
    // The school's authoritative scheduling configuration (model + A/B rotations + school closures), read by every
    // timetable interface. Closures live ONLY in `closures` (merged into rotations at read time; INTERIM until D-RET).
    const closures = [...DEMO_WORLD_SCHOOL_CONFIG[school].closures];
    const rotationConfigId = `${schoolId}-timetable-rotation`;
    const scheduleConfig = schoolRotationConfigSchema.parse({ version: "school-rotation/1.0.0", schoolId,
      scheduleModel: scheduleModelOf(school), rotations, ...(closures.length ? { closures } : {}) });
    await db.policyConfig.upsert({ where: { id: rotationConfigId }, update: { isActive: true, config: scheduleConfig },
      create: { id: rotationConfigId, policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId, createdById: authority, config: scheduleConfig } });
    const policyId = `${schoolId}-preview-policy`;
    if (!lessons.length) {
      // No admitted content for this school's format: the governed policy requires >= 1 lesson, so none is written and
      // any earlier one is deactivated (students then see their timetable, not a School Day). Validation is not relaxed.
      await db.policyConfig.updateMany({ where: { schoolId, policyKey: { in: [LEARNING_PREVIEW_POLICY_KEY, PILOT_RELEASE_APPROVAL_KEY] } }, data: { isActive: false } });
      continue;
    }
    const policy = previewPolicySchema.parse({ version: "learning-preview/1.0.0", status: "PILOT_ONLY", enabled: true, revokedAt: null,
      startsAt: new Date(dayStart - 3600000).toISOString(), endsAt: new Date(dayStart + 13 * 86400000).toISOString(), schoolId,
      studentUserIds: DEMO_WORLD_PERSONAS.filter((p) => p.school === school).map((p) => DEMO_WORLD_USERS[p.key].id), classIds,
      canonicalRecordWrites: false, offlineDelivery: false, lessons }); // rotations: the school config only (one source)
    await db.policyConfig.upsert({ where: { id: policyId }, update: { isActive: true, config: policy },
      create: { id: policyId, policyKey: LEARNING_PREVIEW_POLICY_KEY, scope: "SCHOOL", schoolId, createdById: authority, config: policy } });
    for (const lesson of policy.lessons) {
      const bindingSha256 = pilotApprovalBinding(policy, lesson.selection, lesson.packageHash, scheduleConfig), auditLogId = `${lesson.approvalRecordId}-audit`;
      const config = { status: "AUTHORIZED_PILOT_RELEASE", bindingSha256, auditLogId };
      await db.policyConfig.upsert({ where: { id: lesson.approvalRecordId }, update: { isActive: true, config },
        create: { id: lesson.approvalRecordId, policyKey: PILOT_RELEASE_APPROVAL_KEY, scope: "SCHOOL", schoolId, createdById: authority, config } });
      const details = { bindingSha256, syntheticTestOnly: true, fixture: DEMO_WORLD_MARKER };
      await db.auditLog.upsert({ where: { id: auditLogId }, update: { details }, create: { id: auditLogId, userId: authority, schoolId,
        action: "V4_PILOT_RELEASE_AUTHORIZED", resourceType: "PolicyConfig", resourceId: lesson.approvalRecordId, details } });
    }
  }
  return { fixture: DEMO_WORLD_MARKER, schools: DEMO_WORLD_SCHOOLS, personas: DEMO_WORLD_PERSONAS.map((p) => p.personaId), accountStates: Object.values(states) };
}

export async function runDemoWorldSeed() {
  // Guard BEFORE constructing a client; never load .env files. Output never contains a credential or an email.
  const { url } = syntheticSeedTarget();
  const db = new PrismaClient({ datasources: { db: { url } } });
  try { console.log(JSON.stringify(await seedDemoWorld(db))); } finally { await db.$disconnect(); }
}
if (process.argv[1] && /seed-demo-world\.(?:ts|js)$/.test(process.argv[1]))
  void runDemoWorldSeed().catch((e) => { console.error(e instanceof Error && /^demo_world_[a-z_]+$|^school_day_[a-z_]+$|^Demo /.test(e.message) ? e.message : "demo_world_seed_failed"); process.exit(1); });
