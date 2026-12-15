/**
 * Seeds the two-school demonstration world into a DISPOSABLE synthetic database only (reuses the school-day guard:
 * disposable CI Postgres or a validated synthetic preview target; the database identity is re-checked in-session).
 * Idempotent; every account through the P1-A reconciler (disabled preserved, conflicts refused, authority never granted).
 * Structure (schools, classes, assignments, enrolments) is created, never used to reactivate a suspended school.
 */
import { PrismaClient } from "@prisma/client";
import { preflightDemoScope, reconcileDemoAccount, DemoIdentityConflictError } from "../../lib/demo/demoAccountReconciler";
import { CURRENT_POLICY_VERSION, DATA_POLICY_KEY } from "../../lib/policy/policyVersion";
import {
  DEMO_WORLD_CLASSES, DEMO_WORLD_CLASS_SPECS, DEMO_WORLD_MARKER, DEMO_WORLD_PEOPLE, DEMO_WORLD_PERSONAS, DEMO_WORLD_SCHOOLS,
  DEMO_WORLD_USERS, GRADE_SUBJECTS, demoWorldAccountSpecs, demoWorldCredentials, schoolIdOf, syntheticSeedTarget,
} from "./demo-world-contract";

export async function seedDemoWorld(db: PrismaClient, now = new Date(), env: NodeJS.ProcessEnv = process.env) {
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
  for (const p of DEMO_WORLD_PERSONAS) {
    const userId = DEMO_WORLD_USERS[p.key].id, classId = DEMO_WORLD_CLASSES[p.classKey];
    await db.student.upsert({ where: { id: p.studentId }, update: {}, create: { id: p.studentId, userId, currentGrade: p.grade } });
    await db.enrollment.upsert({ where: { studentId_classId: { studentId: p.studentId, classId } }, update: {}, create: { studentId: p.studentId, classId } });
  }
  const guardianId = DEMO_WORLD_USERS.guardian1A.id, ward = DEMO_WORLD_PERSONAS.find((p) => p.personaId === "1A")!.studentId;
  await db.studentGuardian.upsert({ where: { studentId_guardianId: { studentId: ward, guardianId } }, update: {},
    create: { studentId: ward, guardianId, relation: "Parent (synthetic)" } });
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
