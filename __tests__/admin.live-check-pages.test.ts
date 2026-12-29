import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, requireRole } = vi.hoisted(() => ({
  prismaMock: { user: { findMany: vi.fn() }, notificationLog: { findMany: vi.fn() } },
  requireRole: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ requireRole }));

import { GET } from "@/app/api/admin/notifications/route";
import { calibrationSignal } from "@/lib/placementAudit/calibrationSignal";

const row = { id: "n1", channel: "sms", body: "Hello", createdAt: new Date(), user: { name: "Parent", email: "p@example.test" } };

describe("sent notices", () => {
  beforeEach(() => {
    requireRole.mockResolvedValue({ id: "a1", schoolId: "s1" });
    prismaMock.user.findMany.mockResolvedValue([{ id: "g1" }]);
  });

  it("never sends computer errors or account numbers to the page", async () => {
    prismaMock.notificationLog.findMany.mockResolvedValue([
      { ...row, recipient: "cmmsbbo23002lvo78d0td48z", status: "failed", error: "Invalid `prisma.sMSDeliveryLog.findUnique()` invocation" },
      { ...row, recipient: "p@example.test", status: "sent", error: null },
      { ...row, recipient: "+15005550006", status: "opted_out", error: null },
    ]);
    const text = await (await GET()).text();
    expect(text).not.toMatch(/prisma|invocation|cmmsbbo/i);
    const { logs } = JSON.parse(text);
    expect(logs.map((l: any) => [l.recipient, l.error])).toEqual([[null, "Not sent"], ["p@example.test", null], ["+15005550006", null]]);
  });

  it("does not show why the server failed", async () => {
    prismaMock.notificationLog.findMany.mockRejectedValue(new Error("connect to db.internal failed"));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("db.internal");
  });
});

describe("placement check message", () => {
  it("makes no claim before a teacher has checked a result", () => {
    expect(calibrationSignal(0, 0)).toEqual({ label: "No teacher has checked a result yet", level: "none" });
  });
  it("keeps the same limits after that", () => {
    expect(calibrationSignal(4, 15).level).toBe("green");
    expect(calibrationSignal(4, 30).level).toBe("amber");
    expect(calibrationSignal(4, 31).level).toBe("red");
  });
});
