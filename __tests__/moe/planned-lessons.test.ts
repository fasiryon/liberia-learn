import { describe, expect, it, vi } from "vitest";

const districts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { district: { findMany: districts } } }));
import { getDeliveryComplianceByDistrict } from "@/lib/moe/deliveryCompliance";
import { dueOrTaught } from "@/lib/moe/plannedLessons";

describe("lessons taught as planned", () => {
  it("counts lessons whose day has passed, and lessons already taught", () => {
    expect(dueOrTaught(new Date("2026-12-07T09:00:00Z"))).toEqual({ OR: [{ scheduledDate: { lt: new Date("2026-12-07T00:00:00Z") } }, { isDelivered: true }] });
  });
  it("asks for those lessons only, and gives no percentage for a district with nothing planned", async () => {
    districts.mockResolvedValue([{ id: "d1", name: "Bomi", region: "West", schools: [{ id: "s1", _count: { users: 9 }, classes: [{ scheduledWork: [] }] }] }]);
    const { national, byDistrict } = await getDeliveryComplianceByDistrict();
    expect(districts.mock.calls[0][0].select.schools.select.classes.select.scheduledWork.where).toEqual(dueOrTaught());
    expect([national.compliancePct, byDistrict[0].compliancePct, byDistrict[0].scheduledWorkTotal]).toEqual([null, null, 0]);
  });
});
