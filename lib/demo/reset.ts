import { isDretEnabled } from "@/lib/retention/scheduleItems";
import type { PrismaClient } from "@prisma/client";
import { SCHOOL_DEFS, seedNationalDemo } from "@/scripts/seed-demo";
import { isProduction, isStaging } from "@/lib/environment";
import { previewAutomationDisabled } from "@/lib/previewSideEffects";

export function getDemoSchoolIdsFromEnv(): string[] {
  return (process.env.DEMO_SCHOOL_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function isLiveDemoResetEnabled(): boolean {
  return process.env.ALLOW_LIVE_DEMO_RESET === "true";
}

export function canRunDemoResetInCurrentEnv(): boolean {
  if (isProduction() || isStaging()) {
    return isLiveDemoResetEnabled();
  }
  return true;
}

/**
 * A deployed Preview with DEMO_MODE classifies as demo, not staging. Its synthetic data
 * is changed only by the operator setup, so demo mutation there needs the staging opt-in.
 * Checked after authority so refusals stay authenticated.
 */
export function isDemoMutationAllowedForDeployment(): boolean {
  return !previewAutomationDisabled() || isLiveDemoResetEnabled();
}

/**
 * The schools a demo operation may touch: DEMO_SCHOOL_IDS when configured (every entry must be a seeded demo school),
 * otherwise every seeded demo school (SCHOOL_DEFS). Never a real school (PROD-CFG-01-CODE).
 */
export function resolveDemoSchoolScope(): { schoolIds: string[]; unknown: string[] } {
  const configured = getDemoSchoolIdsFromEnv();
  if (configured.length === 0) return { schoolIds: SCHOOL_DEFS.map((school) => school.id), unknown: [] };
  return { schoolIds: configured, unknown: validateDemoSchoolIds(configured) };
}

export function validateDemoSchoolIds(schoolIds: string[]): string[] {
  const validSchoolIds = new Set<string>(SCHOOL_DEFS.map((school) => school.id));
  return schoolIds.filter((schoolId) => !validSchoolIds.has(schoolId));
}

// Switching off practice leaves existing foreign keys in place. Check only
// PostgreSQL metadata so a reset also works before the migration is installed.
async function retentionInstalled(prisma: PrismaClient): Promise<boolean> {
  const [row] = await prisma.$queryRaw<Array<{ installed: boolean }>>`
    SELECT pg_catalog.to_regclass('"RetentionScheduleItem"') IS NOT NULL AS installed
  `.catch(() => []);
  if (typeof row?.installed !== "boolean") throw new Error("Cannot verify demo reset schema");
  return row.installed;
}

export async function resetDemoSchools(params: {
  prisma: PrismaClient;
  schoolIds: string[];
  /** The platform administrator running the reset; the database requires their audit row to delete D-RET records. */
  actorId: string;
}): Promise<void> {
  const { prisma, schoolIds, actorId } = params;
  const clearRetention = isDretEnabled() || await retentionInstalled(prisma);

  const demoStudents = await prisma.student.findMany({
    where: {
      user: {
        schoolId: { in: schoolIds },
      },
    },
    select: {
      id: true,
      userId: true,
    },
  });

  const studentIds = demoStudents.map((student) => student.id);
  const userIds = demoStudents.map((student) => student.userId);

  await prisma.$transaction([
    prisma.attendanceRecord.deleteMany({
      where: {
        Meeting: {
          is: {
            Class: {
              is: {
                schoolId: { in: schoolIds },
              },
            },
          },
        },
      },
    }),
    prisma.studentProgress.deleteMany({
      where: {
        studentId: { in: userIds.length ? userIds : ["__none__"] },
      },
    }),
    prisma.homeworkSubmission.deleteMany({
      where: {
        studentId: { in: studentIds.length ? studentIds : ["__none__"] },
      },
    }),
    prisma.placementTest.deleteMany({
      where: {
        studentId: { in: studentIds.length ? studentIds : ["__none__"] },
      },
    }),
    prisma.labSession.deleteMany({
      where: {
        schoolId: { in: schoolIds },
      },
    }),
    prisma.guardianMessage.deleteMany({
      where: {
        schoolId: { in: schoolIds },
      },
    }),
    prisma.sMSDeliveryLog.deleteMany({
      where: {
        schoolId: { in: schoolIds },
      },
    }),
    prisma.notificationLog.deleteMany({
      where: {
        user: {
          schoolId: { in: schoolIds },
        },
      },
    }),
    // AuditLog is intentionally excluded — immutable by DB trigger (NR-9).
    // Audit records persist through demo resets by design.
    // Before the owner applies the migration, even a delete matching zero rows would fail.
    ...(clearRetention ? [
      // D-RET timed tasks reference ScheduledWork/Student/Class with RESTRICT, so clear them first. The database refuses
      // deleting retention items without an explicit basis (founder REVISE 2026-11-15): this synthetic reset declares
      // DEMO_RESET, transaction-local to this batch.
      prisma.$executeRaw`SELECT set_config('liberialearn.retention_delete_basis', 'DEMO_RESET', true)`,
      // founder gate-3 R2: one platform-admin audit row per school, in this transaction, before D-RET records are deleted
      prisma.auditLog.createMany({ data: schoolIds.map((schoolId) => ({ userId: actorId, schoolId, action: "demo.reset.retention",
        resourceType: "School", resourceId: schoolId, details: { basis: "DEMO_RESET" } })) }),
      prisma.retentionScheduleItem.deleteMany({
        where: {
          schoolId: { in: schoolIds },
        },
      }),
    ] : []),
    prisma.scheduledWork.deleteMany({
      where: {
        class: {
          schoolId: { in: schoolIds },
        },
      },
    }),
  ]);

  await seedNationalDemo({
    prisma,
    schoolIds,
    allowExisting: true,
    allowProduction: isProduction() || isStaging(),
  });
}
