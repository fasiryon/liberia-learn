import { describe, expect, it, vi } from "vitest";
import { teacherMfaRequired } from "@/lib/auth/teacherMfa";
import { assertTokenFresh } from "@/lib/auth/sessionRevocation";

const { findMany, create } = vi.hoisted(() => ({ findMany: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { policyConfig: { findMany }, auditLog: { create } } }));
const teacher = { id: "t", role: "TEACHER", schoolId: "s" };
const row = { districtId: null, config: { version: "1.0.0", schoolId: "s", teacherSecondFactor: "REQUIRED" } };

describe("teacher MFA policy", () => {
  it("defaults only on confirmed absence or explicit opt-out", async () => {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...row, config: { ...row.config, teacherSecondFactor: "NOT_REQUIRED" } }]);
    expect(await teacherMfaRequired(teacher)).toBe(false);
    expect(await teacherMfaRequired(teacher)).toBe(false);
  });
  it("fails closed and records a sanitized event for malformed, duplicate, missing or unavailable bindings", async () => {
    findMany.mockResolvedValueOnce([{ ...row, config: null }]).mockResolvedValueOnce([row, row]).mockRejectedValueOnce(new Error("private"));
    for (const schoolId of ["s", "s", "s", null]) {
      await expect(teacherMfaRequired({ ...teacher, schoolId })).rejects.toMatchObject({ status: 503 });
    }
    expect(create).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(create.mock.calls)).not.toContain("private");
  });
  it.each(["credentials", "google"])("rejects an existing %s session after tightening", async authProvider => {
    findMany.mockResolvedValueOnce([row]);
    await expect(assertTokenFresh({ ...teacher, authProvider })).rejects.toMatchObject({ status: 401 });
  });
  it.each(["GUARDIAN", "STUDENT"])("leaves %s untouched", async role => {
    expect(await teacherMfaRequired({ role })).toBe(false);
  });
});
