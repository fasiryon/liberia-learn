import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Only the class's own teacher, or an administrator of the class's school, starts or ends a live class. */
const db = vi.hoisted(() => ({ meeting: { findUnique: vi.fn(), update: vi.fn() } }));
const role = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireRole: role }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/push/sendPush", () => ({ sendPushToClass: vi.fn().mockResolvedValue(undefined), sendPushToMany: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: vi.fn() }));
import { POST as start } from "@/app/api/teacher/meetings/[meetingId]/start/route";
import { PATCH as end } from "@/app/api/teacher/meetings/[meetingId]/end/route";

const call = (route: typeof start | typeof end) => route(new Request("http://test/x", { method: route === end ? "PATCH" : "POST" }) as never, { params: { meetingId: "m" } });
const refusedPeople = [
  { id: "a", role: "ADMIN", schoolId: "other" }, { id: "a", role: "ADMIN", schoolId: null }, { id: "t2", role: "TEACHER", schoolId: "s" },
];
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NEXT_PUBLIC_ENABLE_LIVE_CLASS", "true"); });
afterEach(() => vi.unstubAllEnvs());

describe.each([["start", start, "SCHEDULED"], ["end", end, "LIVE"]] as const)("%s", (_name, route, liveStatus) => {
  beforeEach(() => db.meeting.findUnique.mockResolvedValue({ id: "m", classId: "c", liveStatus, startsAt: new Date("2027-01-11T08:00:00Z"), startedAt: new Date(),
    periodName: "1", subject: "MATH", attendees: [], Class: { id: "c", schoolId: "s", teacherId: "t", subject: "MATH" } }));
  it.each(refusedPeople)("refuses $role of school $schoolId ($id)", async (user) => {
    role.mockResolvedValue(user);
    expect((await call(route)).status).toBe(403); expect(db.meeting.update).not.toHaveBeenCalled();
  });
  it.each([{ id: "t", role: "TEACHER", schoolId: "s" }, { id: "a", role: "ADMIN", schoolId: "s" }])("lets the $role of the class's school", async (user) => {
    role.mockResolvedValue(user); db.meeting.update.mockResolvedValue({ joinUrl: "x", jitsiRoomId: "y" });
    expect((await call(route)).status).toBe(200); expect(db.meeting.update).toHaveBeenCalledTimes(1);
  });
});
