/** Who an administrator can reach with the weekly guardian message, and one message for each child. Synthetic data only. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ actor: {} as any, compose: vi.fn(), send: vi.fn() }));
const SCHOOL: Record<string, string> = { "child-A1": "school-A", "child-A2": "school-A", "child-B1": "school-B" };
const LINKS: Record<string, string[]> = { "guardian-A": ["child-A1"], "guardian-B": ["child-B1"], "guardian-AB": ["child-A2", "child-B1"], "guardian-AA": ["child-A1", "child-A2"], "guardian-none": [] };

vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
  return m.actor;
} }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/guardian/sms-service", () => ({ sendGuardianSMS: m.send }));
vi.mock("@/lib/notifications/guardianDigest", () => ({
  mostRecentWeekWindow: () => ({ weekStart: new Date("2027-01-04T00:00:00Z"), weekEnd: new Date("2027-01-08T23:59:59Z") }),
  composeGuardianDigest: m.compose,
}));
vi.mock("@/lib/db", () => {
  const schoolOf = (filter: any) => filter?.student?.user?.schoolId;
  return { prisma: { user: { findMany: async ({ where, select }: any) => Object.keys(LINKS)
    .filter((id) => !where.id?.in || where.id.in.includes(id))
    .filter((id) => !where.guardianOf?.some || LINKS[id].some((child) => !schoolOf(where.guardianOf.some) || SCHOOL[child] === schoolOf(where.guardianOf.some)))
    .map((id) => ({ id, guardianOf: LINKS[id].filter((child) => !schoolOf(select.guardianOf.where) || SCHOOL[child] === schoolOf(select.guardianOf.where)).map((studentId) => ({ studentId })) })) } } };
});

import { POST } from "@/app/api/admin/digest/trigger/route";

const ask = async (body: object) => { const res = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) })); return { status: res.status, body: await res.json() }; };
const children = () => m.compose.mock.calls.flatMap(([input]) => input.studentIds).sort();
const ADMIN_A = { id: "admin-A", role: "ADMIN", schoolId: "school-A" };

beforeEach(() => {
  vi.clearAllMocks(); m.actor = ADMIN_A;
  m.send.mockResolvedValue({ status: "sent", deliveryLogId: "log" });
  m.compose.mockImplementation(async ({ studentIds }: any) => ({ schoolId: SCHOOL[studentIds[0]], primaryStudentId: studentIds[0], studentFirstName: studentIds[0], smsText: `about ${studentIds[0]}`, metrics: { lessonsCompleted: 1, avgScore: null, actionTip: null } }));
});

describe("a school administrator", () => {
  it("reaches only guardians and children of their own school when no guardian is named", async () => {
    const { status, body } = await ask({});
    expect(status).toBe(200);
    expect(new Set(children())).toEqual(new Set(["child-A1", "child-A2"]));
    expect(JSON.stringify(body)).not.toMatch(/guardian-B"|child-B1|school-B/);
    expect(m.send.mock.calls.every(([message]) => message.schoolId === "school-A")).toBe(true);
  });
  it("reaches a named guardian of their own school, for that school's child only", async () => {
    expect((await ask({ guardianIds: ["guardian-AB", "guardian-AB"] })).status).toBe(200);
    expect(children()).toEqual(["child-A2"]);
  });
  it.each([["a foreign guardian", ["guardian-B"]], ["a mixed list", ["guardian-A", "guardian-B"]], ["an unknown id", ["guardian-A", "nobody"]]])("is refused whole for %s, in one same answer", async (_name, guardianIds) => {
    for (const previewOnly of [true, false]) {
      const { status, body } = await ask({ guardianIds, previewOnly });
      expect(status).toBe(403);
      expect(body).toEqual({ error: "You can only send to guardians of children in your school. Nothing was sent." });
    }
    expect(m.compose).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  });
  it("without a school reaches nobody", async () => {
    m.actor = { ...ADMIN_A, schoolId: null };
    expect((await ask({})).status).toBe(403); expect((await ask({ guardianIds: ["guardian-A"] })).status).toBe(403);
    expect(m.compose).not.toHaveBeenCalled();
  });
});

it("a platform administrator keeps every school", async () => {
  m.actor = { id: "platform", role: "ADMIN", schoolId: null, isPlatformAdmin: true };
  expect((await ask({})).status).toBe(200);
  expect(new Set(children())).toEqual(new Set(["child-A1", "child-A2", "child-B1"]));
  expect((await ask({ guardianIds: ["guardian-A", "guardian-B"], previewOnly: true })).status).toBe(200);
});

it("a teacher is refused", async () => {
  m.actor = { id: "t", role: "TEACHER", schoolId: "school-A" };
  expect((await ask({})).status).toBe(403); expect(m.compose).not.toHaveBeenCalled();
});
