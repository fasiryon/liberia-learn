/** One rule for changing a class's schedule: its teacher, a co-teacher for the lesson's subject, or the school's ADMIN. Synthetic data only. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PUBLISHED_LESSON } from "@/__tests__/helpers/publishedLesson";

type Actor = { id: string; role: string; schoolId: string | null };
const m = vi.hoisted(() => ({
  actor: null as unknown as { id: string; role: string; schoolId: string | null },
  create: vi.fn(async () => ({ id: "new-work" })),
  remove: vi.fn(async () => ({})),
  update: vi.fn(async () => ({ completionRate: null, deliveredAt: new Date() })),
  audit: vi.fn(async () => true),
  enqueue: vi.fn(),
}));
const CLASS = { schoolId: "school-A", teacherId: "class-teacher" };
const LESSON = { ...PUBLISHED_LESSON, id: "c-1", grade: 4, subject: "MATH", moeAlignments: null, payload: { title: "Halves" }, deliveryProfile: null };
const ASSIGNMENTS = [
  { schoolId: "school-A", teacherId: "math-coteacher", classId: "class-A", subject: "MATH" },
  { schoolId: "school-A", teacherId: "science-coteacher", classId: "class-A", subject: "SCIENCE" },
  { schoolId: "school-A", teacherId: "colleague", classId: "class-OTHER", subject: "MATH" },
];

vi.mock("@/lib/auth", () => ({
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return m.actor;
  },
}));
vi.mock("@/lib/serverFlags", () => new Proxy({}, {
  has: () => true,
  get: (_t, name) => name === "then" ? undefined : () => name === "isLessonDeliveryTrackingEnabled" || name === "isToolkitLessonIntegrationEnabled",
}));
vi.mock("@/lib/audit", () => ({ logAudit: m.audit, logAuditRequired: m.audit }));
vi.mock("@/lib/offline/offlineQueue", () => ({ enqueue: m.enqueue }));
vi.mock("@/lib/db", () => ({ prisma: {
  class: { findUnique: async ({ where }: any) => where.id === "class-A" ? CLASS : null },
  enrollment: { groupBy: async () => [] },
  homework: { findMany: async () => [] },
  teacherAssignment: { findMany: async ({ where }: any) => ASSIGNMENTS.filter((row) => Object.entries(where).every(([key, value]) => (row as any)[key] === value)) },
  timetable: { findMany: async () => [{ classId: "class-A", teacherId: "timetable-only" }] },
  curriculumContent: { findUnique: async () => LESSON },
  scheduledWork: {
    findUnique: async ({ where }: any) => where.id === "work-A" ? { id: "work-A", classId: "class-A", class: CLASS, content: LESSON } : null,
    findMany: async () => [
      { id: "math-work", classId: "class-A", contentId: "c-1", scheduledDate: new Date("2027-01-11"), content: { ...LESSON, contentId: "c-1" }, progress: [] },
      { id: "science-work", classId: "class-A", contentId: "c-2", scheduledDate: new Date("2027-01-12"), content: { ...LESSON, contentId: "c-2", subject: "SCIENCE" }, progress: [] },
    ],
    create: m.create, delete: m.remove, update: m.update,
  },
} }));

vi.mock("@/lib/records/schoolOperations", () => ({
  listTeacherScheduleForUser: async () => ({ classes: [{ id: "class-A", name: "Grade 4 A", subject: "MATH" }], timetable: [] }),
}));

import { DELETE, GET, POST } from "@/app/api/teacher/schedule/route";
import { PATCH } from "@/app/api/teacher/schedule/[id]/deliver/route";
import { GET as TOOLS } from "@/app/api/teacher/schedule/[id]/tools/route";

const call = (method: string, path: string, body?: object) => new NextRequest(`http://localhost/api/teacher/schedule${path}`, { method, body: body && JSON.stringify(body) });
const at = (id: string) => ({ params: { id } });
const ACTIONS: Record<string, (id?: string) => Promise<Response>> = {
  add: (id = "work-A") => POST(call("POST", "", { contentId: "lesson-1", classId: id === "work-A" ? "class-A" : "class-missing", scheduledDate: "2027-01-11" })),
  remove: (id = "work-A") => DELETE(call("DELETE", `?id=${id}`)),
  deliver: (id = "work-A") => PATCH(call("PATCH", `/${id}/deliver`, {}), at(id)),
  tools: (id = "work-A") => TOOLS(call("GET", `/${id}/tools`), at(id)),
};
const teacher = (id: string, schoolId: string | null = "school-A"): Actor => ({ id, role: "TEACHER", schoolId });
const wrote = () => [m.create, m.remove, m.update, m.audit, m.enqueue].some((fn) => fn.mock.calls.length > 0);

beforeEach(() => { vi.clearAllMocks(); });

describe.each(Object.keys(ACTIONS))("%s", (action) => {
  it.each([
    ["the class teacher", teacher("class-teacher")],
    ["a co-teacher for the lesson's subject", teacher("math-coteacher")],
    ["the school's administrator", { id: "admin-A", role: "ADMIN", schoolId: "school-A" }],
  ])("is allowed for %s", async (_who, actor) => {
    m.actor = actor;
    expect((await ACTIONS[action]()).status).toBe(200);
    expect(wrote()).toBe(action !== "tools");
  });

  it.each([
    ["a colleague in the same school", teacher("colleague")],
    ["a co-teacher for another subject", teacher("science-coteacher")],
    ["a teacher who is only on the timetable", teacher("timetable-only")],
    ["the same teacher id in another school", teacher("class-teacher", "school-B")],
    ["another school's administrator", { id: "admin-B", role: "ADMIN", schoolId: "school-B" }],
    ["an administrator with no school", { id: "admin-0", role: "ADMIN", schoolId: null }],
  ])("is refused for %s, and nothing is written", async (_who, actor) => {
    m.actor = actor;
    const res = await ACTIONS[action]();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/school's administrator can assign you/);
    expect(wrote()).toBe(false);
  });

  it("gives a missing lesson or class the same answer", async () => {
    m.actor = teacher("colleague");
    expect((await ACTIONS[action]("missing")).status).toBe(403);
    expect(wrote()).toBe(false);
  });
});

describe("the week list", () => {
  it.each([
    ["the class teacher", teacher("class-teacher"), [true, true], null],
    ["the school's administrator", { id: "admin-A", role: "ADMIN", schoolId: "school-A" }, [true, true], null],
    ["a mathematics co-teacher", teacher("math-coteacher"), [true, false], ["MATH"]],
    ["a teacher who is only on the timetable", teacher("timetable-only"), [false, false], []],
  ])("keeps every lesson visible and says which ones %s may change", async (_who, actor, canChange, addSubjects) => {
    m.actor = actor as Actor;
    const body = await (await GET(call("GET", "?weekOf=2027-01-11"), undefined as never)).json();
    expect(body.items.map((item: any) => item.canChange)).toEqual(canChange);
    expect(body.classes).toEqual([{ id: "class-A", name: "Grade 4 A", subject: "MATH", addSubjects }]);
  });
});
