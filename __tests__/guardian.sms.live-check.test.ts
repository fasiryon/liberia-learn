import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, liveSend } = vi.hoisted(() => ({
  prismaMock: {
    smsDeliveryLog: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    student: { findUnique: vi.fn() },
    guardianConsent: { findFirst: vi.fn() },
  },
  liveSend: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/metrics/events", () => ({ recordMetricEvent: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/sms", () => ({ selectSmsProvider: () => ({ name: "live", send: liveSend, normalizeError: vi.fn() }) }));

import { sendGuardianSMS } from "@/lib/guardian/sms-service";

const input = {
  schoolId: "s1", studentId: "p1", guardianId: "g1", messageType: "custom" as const,
  payload: { message: "Hello" }, idempotencyKey: "k1",
};

describe("messages to parents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.smsDeliveryLog.findUnique.mockResolvedValue(null);
    prismaMock.smsDeliveryLog.count.mockResolvedValue(0);
    prismaMock.smsDeliveryLog.create.mockResolvedValue({ id: "log1" });
    prismaMock.smsDeliveryLog.update.mockResolvedValue({ id: "log1", status: "sent" });
    prismaMock.guardianConsent.findFirst.mockResolvedValue(null);
    prismaMock.student.findUnique.mockResolvedValue({
      id: "p1", user: { name: "Pupil", schoolId: "s1" },
      guardians: [{ guardian: { id: "g1", guardianPhoneE164: "+15005550006", preferredChannel: "SMS", smsOptIn: true } }],
    });
    liveSend.mockResolvedValue({ ok: true, providerMessageId: "m1" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("looks an earlier message up by a key that the database client knows", async () => {
    vi.stubEnv("ENABLE_LIVE_SMS", "false");
    await sendGuardianSMS(input);
    const key = Object.keys(prismaMock.smsDeliveryLog.findUnique.mock.calls[0][0].where);
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name === "SMSDeliveryLog");
    const known = model!.uniqueIndexes.map((u) => u.name ?? u.fields.join("_"));
    expect(known.length).toBeGreaterThan(0);
    expect(known).toContain(key[0]);
  });

  it.each(["false", ""])("sends nothing while the live switch is %j, and does not say that it was sent", async (value) => {
    vi.stubEnv("ENABLE_LIVE_SMS", value);
    const result = await sendGuardianSMS(input);
    expect(liveSend).not.toHaveBeenCalled();
    expect(result.status).toBe("blocked");
    expect(prismaMock.smsDeliveryLog.create.mock.calls[0][0].data.status).toBe("blocked");
  });

  it("sends once when the live switch is on", async () => {
    vi.stubEnv("ENABLE_LIVE_SMS", "true");
    const result = await sendGuardianSMS(input);
    expect(liveSend).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("sent");
  });
});
