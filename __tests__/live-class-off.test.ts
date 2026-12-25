import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Owner, 25 December 2026: the live video class is hidden for the pilot. An old link or a direct request must not open one. */
const db = vi.hoisted(() => ({ meeting: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() }, class: { findFirst: vi.fn(), findMany: vi.fn() },
  student: { findUnique: vi.fn(), findFirst: vi.fn() }, meetingAttendee: { upsert: vi.fn() } }));
const push = vi.hoisted(() => ({ sendPushToClass: vi.fn(), sendPushToMany: vi.fn() }));
const role = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireRole: role }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/push/sendPush", () => push);
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: vi.fn() }));
import { GET as list, POST as setUp } from "@/app/api/teacher/meetings/route";
import { POST as start } from "@/app/api/teacher/meetings/[meetingId]/start/route";
import { POST as join } from "@/app/api/student/meetings/[meetingId]/join/route";
import { GET as active } from "@/app/api/student/live-sessions/active/route";

const request = () => new Request("http://test/x", { method: "POST", body: JSON.stringify({ classId: "c", scheduledDate: "2027-01-11", periodName: "1" }) }) as never;
const at = { params: { meetingId: "m" } };
beforeEach(() => { vi.clearAllMocks(); role.mockResolvedValue({ id: "u", role: "TEACHER", schoolId: "s" }); });
afterEach(() => vi.unstubAllEnvs());

it.each([undefined, "false", "1", "TRUE"])("setting %s: nothing is set up, started or joined, and no family is told", async (value) => {
  if (value !== undefined) vi.stubEnv("NEXT_PUBLIC_ENABLE_LIVE_CLASS", value);
  for (const answer of [await setUp(request()), await start(request(), at), await join(request(), at)]) {
    expect(answer.status).toBe(404);
    expect(await answer.json()).toEqual({ error: "Live video classes are not available." });
  }
  expect(await (await active(request())).json()).toEqual({ sessions: [] });
  for (const call of [...Object.values(db).flatMap((table) => Object.values(table)), ...Object.values(push)]) expect(call).not.toHaveBeenCalled();
});
it("someone who is not signed in is still refused first", async () => {
  role.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));
  for (const answer of [await setUp(request()), await start(request(), at), await join(request(), at), await active(request())]) expect(answer.status).toBe(401);
});
it.each([[undefined, null], ["true", "https://example.test/room"]])("a teacher's own list (setting %s) gives a join link only when the setting is on", async (value, joinUrl) => {
  if (value) vi.stubEnv("NEXT_PUBLIC_ENABLE_LIVE_CLASS", value);
  db.class.findMany.mockResolvedValue([{ id: "c" }]);
  db.meeting.findMany.mockResolvedValue([{ id: "m", joinUrl: "https://example.test/room", _count: { attendees: 2 } }]);
  const body = await (await list(new Request("http://test/x") as never)).json();
  expect(body.meetings[0]).toMatchObject({ id: "m", joinUrl, attendeeCount: 2 });
});
