// Two-school demo world contract (owner directive 2026-12-15, deliverable F). Pure: no database.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEMO_WORLD_CLASS_SPECS, DEMO_WORLD_CONTROL_STUDENTS, DEMO_WORLD_PEOPLE, DEMO_WORLD_PERSONAS, DEMO_WORLD_SCHOOLS, DEMO_WORLD_USERS,
  demoWorldAccountSpecs, demoWorldCredentials, syntheticSeedTarget,
} from "../scripts/e2e/demo-world-contract";
import { assertDemoIdentityAllowed } from "@/lib/demo/demoAccountReconciler";

const passwords = Object.fromEntries(Object.keys(DEMO_WORLD_USERS).map((k) => [k, `generated-${k}-`.padEnd(32, "x")])) as any;
const specs = demoWorldAccountSpecs(passwords, new Date("2026-12-15T00:00:00Z"));
const by = (key: keyof typeof DEMO_WORLD_USERS) => specs.find((s) => s.email === DEMO_WORLD_USERS[key].email)!;

describe("two-school demo world contract", () => {
  it("has exactly the four owner personas: 1A G4 + 1B G9 in School A, 2A G4 + 2B G9 in School B", () => {
    expect(DEMO_WORLD_PERSONAS.map((p) => [p.personaId, p.school, p.grade])).toEqual([["1A", "A", 4], ["1B", "A", 9], ["2A", "B", 4], ["2B", "B", 9]]);
    for (const p of DEMO_WORLD_PERSONAS) expect(by(p.key)).toMatchObject({ role: "STUDENT", schoolId: DEMO_WORLD_SCHOOLS[p.school], isPlatformAdmin: false });
  });

  it("persona letters are identifiers, not timetable groups: each persona is enrolled in its grade's class of its own school", () => {
    for (const p of DEMO_WORLD_PERSONAS) {
      const cls = DEMO_WORLD_CLASS_SPECS.find((c) => c.classKey === p.classKey)!;
      expect([cls.school, cls.grade]).toEqual([p.school, p.grade]);
    }
    expect(new Set(DEMO_WORLD_PERSONAS.map((p) => p.classKey)).size).toBe(4);
  });

  it("each school is an independent tenant with its own administrator and a Grade 4 and a Grade 9 teacher", () => {
    for (const school of ["A", "B"] as const) {
      const staff = DEMO_WORLD_PEOPLE.filter((p) => p.school === school && p.role !== "STUDENT" && p.role !== "GUARDIAN");
      expect(staff.map((p) => p.role).sort()).toEqual(["ADMIN", "TEACHER", "TEACHER"]);
      for (const c of DEMO_WORLD_CLASS_SPECS.filter((c) => c.school === school))
        expect(DEMO_WORLD_PEOPLE.find((p) => p.key === c.teacher)!.school).toBe(school);
    }
  });

  it("national roles exist once each, carry no school, and only the platform administrator holds platform authority", () => {
    expect(specs.filter((s) => s.role === "MOE_OFFICIAL")).toHaveLength(1);
    expect(specs.filter((s) => s.isPlatformAdmin).map((s) => s.email)).toEqual([DEMO_WORLD_USERS.platform.email]);
    expect(by("moe").schoolId).toBeNull(); expect(by("platform").schoolId).toBeNull();
    expect(specs.filter((s) => s.role === "DISTRICT_ADMIN").map((s) => s.email)).toEqual([DEMO_WORLD_USERS.districtAdmin.email]);
    expect(by("districtAdmin").schoolId).toBeNull(); expect(by("districtAdmin").isPlatformAdmin).toBe(false);
  });

  it("every identity is synthetic and inside the explicit demo scope (reserved .invalid domain), with unique emails and ids", () => {
    const users = Object.values(DEMO_WORLD_USERS);
    expect(new Set(users.map((u) => u.email)).size).toBe(users.length);
    expect(new Set(users.map((u) => u.id)).size).toBe(users.length);
    for (const s of specs) expect(() => assertDemoIdentityAllowed(s.email, new Set(), {})).not.toThrow();
  });

  it("credentials come only from the generated environment value; none is in source or the identities fixture", () => {
    expect(() => demoWorldCredentials({} as NodeJS.ProcessEnv)).toThrow("demo_world_generated_credentials_required");
    expect(() => demoWorldCredentials({ DEMO_WORLD_SYNTHETIC_PASSWORDS: JSON.stringify({ ...passwords, moe: "short" }) } as unknown as NodeJS.ProcessEnv)).toThrow("demo_world_generated_credentials_required");
    expect(demoWorldCredentials({ DEMO_WORLD_SYNTHETIC_PASSWORDS: JSON.stringify(passwords) } as unknown as NodeJS.ProcessEnv)).toEqual(passwords);
    for (const f of ["scripts/e2e/demo-world-identities.json", "scripts/e2e/demo-world-contract.ts", "scripts/e2e/seed-demo-world.ts"])
      expect(readFileSync(f, "utf8")).not.toMatch(/password"\s*:|hashedPwd\s*:\s*["']/i);
    for (const s of specs) expect(JSON.stringify(s.create)).not.toMatch(/generated-/);
  });

  it("refuses any database that is not the disposable synthetic target (reused school-day guard)", () => {
    const ok = { E2E_SYNTHETIC: "1", CI: "true", DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/e2e" };
    expect(syntheticSeedTarget(ok as any)).toMatchObject({ database: "e2e", mode: "ci" });
    for (const bad of [{ ...ok, CI: "" }, { ...ok, VERCEL: "1" }, { ...ok, DATABASE_URL: "postgresql://postgres:postgres@db.example.com:5432/e2e" },
      { ...ok, DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/liberialearn" }])
      expect(() => syntheticSeedTarget(bad as any)).toThrow(/school_day_/);
  });
});

describe("ineligible control student (owner 12-15 navigation item 8)", () => {
  it("is an enrolled school-A student who is never a persona and is never admitted by a policy", async () => {
    expect(DEMO_WORLD_CONTROL_STUDENTS.map((c) => c.key)).toEqual(["controlAX"]);
    expect(DEMO_WORLD_PERSONAS.some((p) => (p.key as string) === "controlAX")).toBe(false);
    expect(DEMO_WORLD_PEOPLE.find((p) => p.key === "controlAX")).toMatchObject({ role: "STUDENT", school: "A", isPlatformAdmin: false });
    const src = (await import("node:fs")).readFileSync("scripts/e2e/seed-demo-world.ts", "utf8");
    expect(src).toMatch(/studentUserIds: DEMO_WORLD_PERSONAS\.filter/);
  });
});
