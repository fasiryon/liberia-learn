/**
 * Two-school demonstration world (owner directive 2026-12-15, deliverable F). Synthetic and disposable only.
 *   School A: 1A (Grade 4), 1B (Grade 9), a Grade 4 and a Grade 9 teacher, a school administrator; guardian of 1A.
 *   School B: 2A (Grade 4), 2B (Grade 9), a Grade 4 and a Grade 9 teacher, a school administrator.
 *   National: one MOE official and one platform administrator (no duplicated national roles); one district
 *   administrator (no school), added 12-16 for the owner's two-step directive (item 1 names district administrators).
 * 1A/1B/2A/2B are PERSONA IDENTIFIERS, never timetable groups: each student follows the full A/B timetable of their grade.
 * Credentials come only from DEMO_WORLD_SYNTHETIC_PASSWORDS (JSON, generated per run); none is in source, logs or fixtures.
 * Every account goes through the P1-A reconciler (lib/demo/demoAccountReconciler.ts).
 */
import type { ScheduleModel } from "./demo-world-timetable";
import { z } from "zod";
import type { Role, Subject } from "@prisma/client";
import identities from "./demo-world-identities.json";
import type { DemoAccountSpec } from "../../lib/demo/demoAccountReconciler";
export { requireSyntheticSchoolDayDatabase, syntheticSeedTarget } from "./school-day-contract";

export const DEMO_WORLD_MARKER = "SYNTHETIC TWO-SCHOOL DEMO ONLY";
export const DEMO_WORLD_SCHOOLS = identities.DEMO_WORLD_SCHOOLS;
/** A fixed Monday: the G9 rotation is continuous from here across reseeds (never reset to A on a Monday). */
export const DEMO_WORLD_ROTATION_ANCHOR = identities.DEMO_WORLD_ROTATION_ANCHOR;
export const DEMO_WORLD_CLASSES = identities.DEMO_WORLD_CLASSES;
export const DEMO_WORLD_USERS = identities.DEMO_WORLD_USERS;
export type DemoWorldKey = keyof typeof DEMO_WORLD_USERS;
const KEYS = Object.keys(DEMO_WORLD_USERS) as DemoWorldKey[];

const credentialSchema = z.strictObject(Object.fromEntries(KEYS.map((k) => [k, z.string().min(24)])) as Record<DemoWorldKey, z.ZodString>);
export function demoWorldCredentials(env: NodeJS.ProcessEnv = process.env): Record<DemoWorldKey, string> {
  try { return credentialSchema.parse(JSON.parse(env.DEMO_WORLD_SYNTHETIC_PASSWORDS || "")) as Record<DemoWorldKey, string>; }
  catch { throw Error("demo_world_generated_credentials_required"); }
}

type SchoolKey = keyof typeof DEMO_WORLD_SCHOOLS;
type Person = { key: DemoWorldKey; role: Role; school: SchoolKey | null; isPlatformAdmin: boolean; name: string };
export type Persona = { key: "student1A" | "student1B" | "student2A" | "student2B"; personaId: "1A" | "1B" | "2A" | "2B";
  school: SchoolKey; grade: 4 | 9; classKey: keyof typeof DEMO_WORLD_CLASSES; studentId: string };

export const DEMO_WORLD_PEOPLE: readonly Person[] = [
  { key: "adminA", role: "ADMIN", school: "A", isPlatformAdmin: false, name: "School A Administrator" },
  { key: "teacherA4", role: "TEACHER", school: "A", isPlatformAdmin: false, name: "School A Grade 4 Teacher" },
  { key: "teacherA9", role: "TEACHER", school: "A", isPlatformAdmin: false, name: "School A Grade 9 Teacher" },
  { key: "student1A", role: "STUDENT", school: "A", isPlatformAdmin: false, name: "Student 1A" },
  { key: "student1B", role: "STUDENT", school: "A", isPlatformAdmin: false, name: "Student 1B" },
  { key: "guardian1A", role: "GUARDIAN", school: "A", isPlatformAdmin: false, name: "Guardian of 1A" },
  { key: "adminB", role: "ADMIN", school: "B", isPlatformAdmin: false, name: "School B Administrator" },
  { key: "teacherB4", role: "TEACHER", school: "B", isPlatformAdmin: false, name: "School B Grade 4 Teacher" },
  { key: "teacherB9", role: "TEACHER", school: "B", isPlatformAdmin: false, name: "School B Grade 9 Teacher" },
  { key: "student2A", role: "STUDENT", school: "B", isPlatformAdmin: false, name: "Student 2A" },
  { key: "student2B", role: "STUDENT", school: "B", isPlatformAdmin: false, name: "Student 2B" },
  { key: "controlAX", role: "STUDENT", school: "A", isPlatformAdmin: false, name: "Control student AX (not in the pilot)" },
  { key: "moe", role: "MOE_OFFICIAL", school: null, isPlatformAdmin: false, name: "MOE Official" },
  { key: "platform", role: "ADMIN", school: null, isPlatformAdmin: true, name: "Platform Administrator" },
  { key: "districtAdmin", role: "DISTRICT_ADMIN", school: null, isPlatformAdmin: false, name: "District Administrator" },
];

export const DEMO_WORLD_PERSONAS: readonly Persona[] = [
  { key: "student1A", personaId: "1A", school: "A", grade: 4, classKey: "A4", studentId: "demo-world-student-1a" },
  { key: "student1B", personaId: "1B", school: "A", grade: 9, classKey: "A9", studentId: "demo-world-student-1b" },
  { key: "student2A", personaId: "2A", school: "B", grade: 4, classKey: "B4", studentId: "demo-world-student-2a" },
  { key: "student2B", personaId: "2B", school: "B", grade: 9, classKey: "B9", studentId: "demo-world-student-2b" },
];

/** Enrolled students the pilot policy does NOT admit (owner 12-15 nav item 8: ineligible students stay refused). Never
 * personas, never in any policy's studentUserIds; they exist only to prove the existing admission refuses them. */
export type ControlStudent = { key: "controlAX"; school: SchoolKey; grade: 4 | 9; classKey: keyof typeof DEMO_WORLD_CLASSES; studentId: string };
export const DEMO_WORLD_CONTROL_STUDENTS: readonly ControlStudent[] = [
  { key: "controlAX", school: "A", grade: 4, classKey: "A4", studentId: "demo-world-student-ax" },
];

/** Grade-level subjects taught by each grade's teacher (Social Studies is CIVICS, as in the G4 school-day seed). AgriTech
 * (G9 day B) has no Subject enum value yet: the A/B layer marks it unavailable rather than borrowing another subject. */
export const GRADE_SUBJECTS: Record<4 | 9, readonly Subject[]> = {
  4: ["MATH", "SCIENCE", "ENGLISH", "CIVICS", "COMPUTER_SCIENCE", "ENGINEERING"],
  9: ["MATH", "SCIENCE", "ENGLISH", "CIVICS", "COMPUTER_SCIENCE", "ENGINEERING"],
};
export const DEMO_WORLD_CLASS_SPECS = [
  { classKey: "A4", school: "A", grade: 4, teacher: "teacherA4" },
  { classKey: "A9", school: "A", grade: 9, teacher: "teacherA9" },
  { classKey: "B4", school: "B", grade: 4, teacher: "teacherB4" },
  { classKey: "B9", school: "B", grade: 9, teacher: "teacherB9" },
] as const;

/** Per-school instructional configuration (owner correction 12-15): the scheduling model and the school's own calendar
 * belong to the SCHOOL; every class inherits its school's model; nothing is keyed to a student. Both run at once. */
export const DEMO_WORLD_SCHOOL_CONFIG: Record<SchoolKey, { scheduleModel: ScheduleModel; closures: readonly string[] }> = {
  A: { scheduleModel: "TRADITIONAL_45", closures: [] },
  B: { scheduleModel: "BLOCK_90", closures: [] },
};
export const scheduleModelOf = (school: SchoolKey): ScheduleModel => DEMO_WORLD_SCHOOL_CONFIG[school].scheduleModel;

export const schoolIdOf = (school: SchoolKey | null) => (school ? DEMO_WORLD_SCHOOLS[school] : null);

/** The explicit demo identity scope, as reconciler specs. Pure: no database, no clock beyond `now`. */
export function demoWorldAccountSpecs(passwords: Record<DemoWorldKey, string>, now: Date): DemoAccountSpec[] {
  return DEMO_WORLD_PEOPLE.map((p) => ({
    email: DEMO_WORLD_USERS[p.key].email, role: p.role, schoolId: schoolIdOf(p.school), isPlatformAdmin: p.isPlatformAdmin,
    password: passwords[p.key],
    create: { id: DEMO_WORLD_USERS[p.key].id, name: `${p.name} (${DEMO_WORLD_MARKER})`, emailVerified: now,
      welcomeCompletedAt: now, privacyAcceptedAt: now, tourCompletedAt: now },
  }));
}
