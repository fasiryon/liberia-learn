import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockStudentFindMany = vi.hoisted(() => vi.fn());
const mockTransaction = vi.hoisted(() => vi.fn());
const mockRetentionSchema = vi.hoisted(() => vi.fn());
const mockDeleteMany = vi.hoisted(() => vi.fn(() => ({ mocked: true })));
const mockRetentionDeleteMany = vi.hoisted(() => vi.fn(() => ({ mocked: true })));
const mockSeedNationalDemo = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: mockRetentionSchema,
    // The reset batch declares the D-RET delete basis (founder REVISE 2026-11-15); harness stub only.
    $executeRaw: vi.fn(() => ({ mocked: true })),
    student: {
      findMany: mockStudentFindMany,
    },
    attendanceRecord: { deleteMany: mockDeleteMany },
    studentProgress: { deleteMany: mockDeleteMany },
    homeworkSubmission: { deleteMany: mockDeleteMany },
    placementTest: { deleteMany: mockDeleteMany },
    labSession: { deleteMany: mockDeleteMany },
    guardianMessage: { deleteMany: mockDeleteMany },
    sMSDeliveryLog: { deleteMany: mockDeleteMany },
    notificationLog: { deleteMany: mockDeleteMany },
    auditLog: { deleteMany: mockDeleteMany, createMany: vi.fn(() => ({ mocked: true })) }, // reset now audits D-RET deletion (harness stub)
    retentionScheduleItem: { deleteMany: mockRetentionDeleteMany },
    scheduledWork: { deleteMany: mockDeleteMany },
    $transaction: mockTransaction,
  },
}));

vi.mock("@/scripts/seed-demo", () => ({
  SCHOOL_DEFS: [{ id: "school-cha" }, { id: "school-mcs" }],
  seedNationalDemo: mockSeedNationalDemo,
}));

describe("POST /api/demo/reset", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.DEMO_MODE = "true";
    process.env.DEMO_SCHOOL_IDS = "school-cha,school-mcs";
    mockStudentFindMany.mockResolvedValue([
      { id: "student-1", userId: "user-1" },
      { id: "student-2", userId: "user-2" },
    ]);
    mockRequireUser.mockResolvedValue({ id: "platform-admin-1", isPlatformAdmin: true });
    mockTransaction.mockResolvedValue(undefined);
    mockRetentionSchema.mockResolvedValue([{ installed: false }]);
    mockSeedNationalDemo.mockResolvedValue(undefined);
  });

  it("returns 403 when demo mode is disabled", async () => {
    process.env.DEMO_MODE = "false";
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(new Request("http://localhost/api/demo/reset", { method: "POST" }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Live demo reset is not enabled in this environment",
    });
  }, 15_000);

  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockRejectedValueOnce(new Error("Unauthorized"));
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(
      new Request("http://localhost/api/demo/reset", { method: "POST" })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  }, 15_000);

  it("returns 400 when demo school IDs are not configured", async () => {
    process.env.DEMO_SCHOOL_IDS = "";
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(
      new Request("http://localhost/api/demo/reset", {
        method: "POST",
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "DEMO_SCHOOL_IDS not configured" });
  }, 15_000);

  it.each([undefined, "false", "true"])("resets authorized schools with DRET_ENABLED=%s", async (flag) => {
    vi.stubEnv("DRET_ENABLED", flag);
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(
      new Request("http://localhost/api/demo/reset", {
        method: "POST",
      })
    );

    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(mockStudentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user: {
            schoolId: { in: ["school-cha", "school-mcs"] },
          },
        },
      })
    );
    const { prisma } = await import("@/lib/db");
    if (flag === "true") {
      expect(mockRetentionSchema).not.toHaveBeenCalled();
      expect(mockRetentionDeleteMany).toHaveBeenCalledWith({ where: { schoolId: { in: ["school-cha", "school-mcs"] } } });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.auditLog.createMany).toHaveBeenCalledTimes(1);
    } else {
      expect(mockRetentionSchema).toHaveBeenCalledOnce();
      expect(mockRetentionDeleteMany).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.auditLog.createMany).not.toHaveBeenCalled();
    }
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockSeedNationalDemo).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolIds: ["school-cha", "school-mcs"],
        allowExisting: true,
        allowProduction: false,
      })
    );
    expect(payload.success).toBe(true);
    expect(payload.message).toBe("Demo data reset");
    expect(typeof payload.resetAt).toBe("string");
  }, 15_000);

  it("cleans up existing demo retention records after the feature is switched off", async () => {
    vi.stubEnv("DRET_ENABLED", "false");
    mockRetentionSchema.mockResolvedValue([{ installed: true }]);
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(new Request("http://localhost/api/demo/reset", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(mockRetentionDeleteMany).toHaveBeenCalledWith({ where: { schoolId: { in: ["school-cha", "school-mcs"] } } });
    const { prisma } = await import("@/lib/db");
    expect(prisma.auditLog.createMany).toHaveBeenCalledWith({
      data: ["school-cha", "school-mcs"].map(schoolId => expect.objectContaining({
        schoolId, userId: "platform-admin-1", action: "demo.reset.retention",
      })),
    });
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockSeedNationalDemo).toHaveBeenCalledOnce();
  });

  it("does not reset or reseed when the retention schema check fails", async () => {
    vi.stubEnv("DRET_ENABLED", "false");
    mockRetentionSchema.mockRejectedValueOnce(new Error("schema lookup failed"));
    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(new Request("http://localhost/api/demo/reset", { method: "POST" }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Cannot verify demo reset schema" });
    expect(mockTransaction).not.toHaveBeenCalled();
    expect(mockSeedNationalDemo).not.toHaveBeenCalled();
  });

  it("allows protected production reset when explicitly enabled", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      DEMO_MODE: "false",
      VERCEL_ENV: "production",
      ALLOW_LIVE_DEMO_RESET: "true",
    });

    const { POST } = await import("@/app/api/demo/reset/route");
    const response = await POST(new Request("http://localhost/api/demo/reset", { method: "POST" }));

    expect(response.status).toBe(200);
    expect(mockSeedNationalDemo).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolIds: ["school-cha", "school-mcs"],
        allowExisting: true,
        allowProduction: true,
      })
    );
  }, 15_000);
});
