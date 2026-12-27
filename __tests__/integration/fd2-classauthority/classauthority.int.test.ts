import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_target, key) => { if (key === "then") return undefined; throw Error("Global authority client forbidden in pool-1 transaction"); } }) }));
import { authorizeClassAccessWithClient } from "@/lib/authz/classAuthority";

const enabled = process.env.LL_FD2_HELPER_DB_TEST === "1";
const ids = { school: "fd2-unit-school", otherSchool: "fd2-unit-other", teacher: "fd2-unit-teacher", other: "fd2-unit-co", cls: "fd2-unit-class", foreign: "fd2-unit-foreign" };
let db: PrismaClient;
let observer: PrismaClient;
const teacher = { id: ids.teacher, role: "TEACHER" as const, schoolId: ids.school };
const official = { classId: ids.cls, fn: "class.grade.official" as never };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe.skipIf(!enabled)("FD-2 official class authority, native PostgreSQL pool-1", () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== "127.0.0.1" || url.port !== "55432" || !/^\/t2_fd2_helper_\d+$/.test(url.pathname) || url.searchParams.get("connection_limit") !== "1") throw Error("Owned pool-1 target required");
    db = new PrismaClient(); observer = new PrismaClient();
    await db.school.createMany({ data: [{ id: ids.school, name: "Synthetic FD2 school" }, { id: ids.otherSchool, name: "Synthetic foreign school" }] });
    await db.user.createMany({ data: [
      { id: ids.teacher, email: "fd2-own@example.invalid", role: "TEACHER", schoolId: ids.school },
      { id: ids.other, email: "fd2-co@example.invalid", role: "TEACHER", schoolId: ids.school },
    ] });
    await db.class.createMany({ data: [
      { id: ids.cls, name: "Synthetic class", schoolId: ids.school, teacherId: ids.teacher, subject: "MATH" },
      { id: ids.foreign, name: "Synthetic foreign class", schoolId: ids.otherSchool, subject: "MATH" },
    ] });
    await db.teacherAssignment.create({ data: { schoolId: ids.school, teacherId: ids.other, classId: ids.cls, subject: "MATH" } });
  });
  beforeEach(async () => { await db.class.update({ where: { id: ids.cls }, data: { teacherId: ids.teacher } }); });
  afterAll(async () => { await db?.$disconnect(); await observer?.$disconnect(); });

  it("class teacher and school ADMIN are allowed inside the supplied pool-1 transaction", async () => {
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, official))).toEqual({ allowed: true, basis: "CLASS_TEACHER" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, { ...teacher, id: "synthetic-admin", role: "ADMIN" }, official))).toEqual({ allowed: true, basis: "SCHOOL_ADMIN" });
  });
  it("a subject assignment grants instructional review but never an official-grade function", async () => {
    const co = { ...teacher, id: ids.other };
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, co, { classId: ids.cls, subject: "MATH", fn: "class.assessment.review" }))).toEqual({ allowed: true, basis: "SUBJECT_ASSIGNMENT" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, co, official))).toEqual({ allowed: false, reason: "class_teacher_only" });
  });
  it("foreign/missing class, null school, non-teacher role and section-C changes remain refused", async () => {
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, { ...official, classId: ids.foreign }))).toEqual({ allowed: false, reason: "cross_school" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, { ...official, classId: "missing" }))).toEqual({ allowed: false, reason: "class_missing" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, { ...teacher, schoolId: null }, official))).toEqual({ allowed: false, reason: "no_viewer_school" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, { ...teacher, role: "STUDENT" }, official))).toEqual({ allowed: false, reason: "role_not_permitted" });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, { ...teacher, role: "ADMIN" }, { classId: ids.cls, fn: "promotion.change" }))).toEqual({ allowed: false, reason: "official_function_not_available" });
  });
  it("a teacher reassignment committed before the transaction is observed", async () => {
    await observer.class.update({ where: { id: ids.cls }, data: { teacherId: ids.other } });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, official))).toEqual({ allowed: false, reason: "class_teacher_only" });
  });
  it("Class FOR SHARE serializes a later teacher reassignment until the authority transaction commits", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let signal!: () => void;
    const locked = new Promise<void>(resolve => { signal = resolve; });
    let changed = false;
    const holding = db.$transaction(async tx => {
      const decision = await authorizeClassAccessWithClient(tx, teacher, official);
      expect(decision).toEqual({ allowed: true, basis: "CLASS_TEACHER" });
      signal(); await gate;
      return decision;
    }, { timeout: 10000 });
    let reassign: Promise<unknown> | undefined;
    try {
      await Promise.race([locked, holding]);
      reassign = observer.class.update({ where: { id: ids.cls }, data: { teacherId: ids.other } }).then(value => { changed = true; return value; });
      await pause(100);
      expect(changed).toBe(false);
      release(); await holding; await reassign;
      expect(changed).toBe(true);
      expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, official))).toEqual({ allowed: false, reason: "class_teacher_only" });
    } finally { release(); await Promise.allSettled([holding, ...(reassign ? [reassign] : [])]); }
  });
  it("an unassigned class with no primary teacher cannot grant official authority", async () => {
    await db.class.update({ where: { id: ids.cls }, data: { teacherId: null } });
    expect(await db.$transaction(tx => authorizeClassAccessWithClient(tx, teacher, official))).toEqual({ allowed: false, reason: "class_teacher_only" });
  });
});
