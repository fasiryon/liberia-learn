import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AcademicEnrollmentStatus, PrismaClient } from "@prisma/client";
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_12_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec12_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch {}
if (process.env.LL_REC_12_DB_TEST === "1" && !admitted) throw Error("REC-12 requires own loopback PostgreSQL database/pool2");
if (process.env.LL_REC_NATIVE_EXPECTED === "12" && !admitted) {
  const target = new URL(process.env.DATABASE_URL ?? "http://missing.invalid");
  throw Error(JSON.stringify({ admission: "REC-12 refused", optIn: process.env.LL_REC_12_DB_TEST ?? null, host: target.hostname, port: target.port, database: target.pathname, pool: target.searchParams.get("connection_limit") }));
}

describe.skipIf(!admitted)("REC-12 preserve existing target-year history", () => {
  let db: PrismaClient; let promote: typeof import("@/lib/academics/promotion").promoteStudents;
  let retain: typeof import("@/lib/academics/promotion").retainStudents;
  let serial = 0;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    for (const key of ["RECORDS_V2_SYNTHETIC_DEMO_ENABLED", "GAM_SYNTHETIC_DEMO_ENABLED", "DEMO_MODE"]) vi.stubEnv(key, "");
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-demo");
    ({ prisma: db } = await import("@/lib/db"));
    ({ promoteStudents: promote, retainStudents: retain } = await import("@/lib/academics/promotion"));
    for (const suffix of ["A", "B", "demo"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: "Synthetic only" } });
      await db.user.create({ data: { id: `admin-${suffix}`, email: `admin-${suffix}@example.invalid`, role: "ADMIN", schoolId: `school-${suffix}` } });
      for (const year of [0, 1]) await db.academicYear.create({ data: { id: `year-${suffix}-${year}`, schoolId: `school-${suffix}`, yearLabel: `Synthetic ${year}`, startDate: new Date(2025 + year, 8, 1), endDate: new Date(2026 + year, 6, 15) } });
    }
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  async function learner(grade = 4, suffix = "A") {
    const id = `learner-${++serial}`;
    await db.user.create({ data: { id: `user-${id}`, role: "STUDENT", email: `${id}@example.invalid`, schoolId: `school-${suffix}` } });
    await db.student.create({ data: { id, userId: `user-${id}`, currentGrade: grade } });
    const source = await db.academicEnrollment.create({ data: { studentId: id, schoolId: `school-${suffix}`, academicYearId: `year-${suffix}-0`, grade, status: "ACTIVE" } });
    return { id, source };
  }
  const run = (id: string) => promote("school-A", "year-A-0", "year-A-1", [id], "admin-A");
  for (const status of ["ACTIVE", "COMPLETED", "PROMOTED", "RETAINED", "TRANSFERRED", "GRADUATED"] as AcademicEnrollmentStatus[]) {
    it(`existing ${status} target is skipped unchanged, never reactivated`, async () => {
      const { id, source } = await learner();
      const target = await db.academicEnrollment.create({ data: { studentId: id, schoolId: "school-A", academicYearId: "year-A-1", grade: 5, status } });
      const result = await run(id); expect(result).toEqual({ promoted: [], skipped: [id], errors: [] });
      expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: target.id } })).toEqual(target);
      expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source);
      expect((await db.student.findUniqueOrThrow({ where: { id } })).currentGrade).toBe(4);
      expect(await db.transcript.count({ where: { studentId: id } })).toBe(0);
    });
  }
  for (const grade of [4, 9]) it(`a legitimate Grade ${grade} promotion still commits all records`, async () => {
    const { id, source } = await learner(grade); expect(await run(id)).toEqual({ promoted: [id], skipped: [], errors: [] });
    expect((await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).status).toBe("PROMOTED");
    expect(await db.academicEnrollment.findFirstOrThrow({ where: { studentId: id, academicYearId: "year-A-1" } })).toMatchObject({ grade: grade + 1, status: "ACTIVE" });
    expect((await db.student.findUniqueOrThrow({ where: { id } })).currentGrade).toBe(grade + 1);
    expect(await db.transcript.findFirstOrThrow({ where: { studentId: id } })).toMatchObject({ schoolId: "school-A", grade: grade + 1, academicYearId: "year-A-1" });
  });
  it("a foreign-school learner is denied without mutation", async () => {
    const { id, source } = await learner(4, "B"); const result = await run(id); expect(result.errors).toHaveLength(1); expect(result.promoted).toEqual([]);
    expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source);
    expect(await db.academicEnrollment.count({ where: { studentId: id } })).toBe(1);
  });
  it("another school's target year is refused", async () => {
    const { id, source } = await learner(); await expect(promote("school-A", "year-A-0", "year-B-1", [id], "admin-A")).rejects.toMatchObject({ status: 404 });
    expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source);
  });
  it("a failed transcript write atomically rolls back source, target and current grade", async () => {
    const { id, source } = await learner();
    await db.$executeRawUnsafe('CREATE FUNCTION rec12_refuse_transcript() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic transcript refusal\'; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec12_transcript_failure BEFORE INSERT ON "Transcript" FOR EACH ROW EXECUTE FUNCTION rec12_refuse_transcript()');
    try { expect((await run(id)).errors).toHaveLength(1); expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source); expect(await db.academicEnrollment.count({ where: { studentId: id } })).toBe(1); expect((await db.student.findUniqueOrThrow({ where: { id } })).currentGrade).toBe(4); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec12_transcript_failure ON "Transcript"'); await db.$executeRawUnsafe('DROP FUNCTION rec12_refuse_transcript()'); }
  });
  it("FD-2 still blocks governed demo promotion and audits refusal", async () => {
    const { id, source } = await learner(4, "demo"); await expect(promote("school-demo", "year-demo-0", "year-demo-1", [id], "admin-demo")).rejects.toMatchObject({ code: "RECORDS_V2_GOVERNED" });
    expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source);
    expect(await db.auditLog.count({ where: { action: "records.legacy_write.refused", schoolId: "school-demo" } })).toBe(1);
  });
  it("retention's existing all-status target behavior remains consistent", async () => {
    const { id, source } = await learner(); await db.academicEnrollment.create({ data: { studentId: id, schoolId: "school-A", academicYearId: "year-A-1", grade: 4, status: "TRANSFERRED" } });
    expect(await retain("school-A", "year-A-0", "year-A-1", [id], "admin-A")).toEqual({ promoted: [], skipped: [id], errors: [] });
    expect(await db.academicEnrollment.findUniqueOrThrow({ where: { id: source.id } })).toEqual(source);
  });
});
