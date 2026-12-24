// @vitest-environment jsdom
// A pupil nobody marked stays "not marked": never saved as absent, and no parent is told anything.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { studentId: string; classId: string; schoolId: string; date: Date; status: string; notes: string | null };
const db = vi.hoisted(() => ({ rows: [] as Row[], meetings: [] as object[], records: [] as object[], classSchool: "s1" }));
const push = vi.hoisted(() => vi.fn(async () => undefined));
const teacher = vi.hoisted(() => ({ id: "t1", role: "TEACHER", schoolId: "s1", name: "Mary Pewee" }));
const pupils = ["a", "b", "c"];

vi.mock("@/lib/db", () => ({ prisma: {
  school: { findUnique: async () => null },
  class: { findMany: async () => [{ id: "g7", name: "Grade 7", subject: "MATH" }], findFirst: async ({ where }: any) => where.schoolId === db.classSchool ? { id: "g7", teacherId: "t1" } : null },
  enrollment: { findMany: async () => pupils.map((id) => ({ studentId: id, Student: { id, currentGrade: 7, user: { name: `Pupil ${id}`, email: null } } })) },
  attendance: {
    findMany: async () => db.rows.map((row) => ({ ...row })),
    upsert: async ({ create, update }: any) => { let row = db.rows.find((one) => one.studentId === create.studentId); if (row) Object.assign(row, update); else db.rows.push(row = { ...create }); return { ...row }; },
  },
  studentGuardian: { findMany: async ({ where }: any) => where.studentId.in.map((id: string) => ({ guardianId: `parent-${id}`, student: { id, user: { name: `Pupil ${id}` } } })) },
  meeting: { create: async ({ data }: any) => { db.meetings.push(data); return { id: "m1", ...data }; }, findMany: async () => [] },
  attendanceRecord: { createMany: async ({ data }: any) => { db.records.push(...data); return { count: data.length }; } },
  $transaction: async (work: any) => (typeof work === "function" ? work((await import("@/lib/db")).prisma) : Promise.all(work)),
} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => teacher, requireRole: async () => teacher }));
vi.mock("@/lib/authz/classAuthority", async (original) => ({ ...(await original<object>()), authorizeClassAccess: async () => ({ allowed: true }) }));
vi.mock("@/lib/policy/policyEngine", () => ({ validateAttendanceCompliance: async () => undefined }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: async () => undefined }));
vi.mock("@/lib/push/sendPush", () => ({ sendPushToUser: push }));

import { GET as meetings, POST as startMeeting } from "@/app/api/attendance/route";
import { GET, POST } from "@/app/api/teacher/attendance/route";
import AttendancePage from "@/app/teacher/attendance/page";

let root: Root, host: HTMLDivElement, sent: any[];
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)); });
const pick = (name: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="Attendance for Pupil ${name}"]`)!;
const saveButton = () => [...host.querySelectorAll("button")].find((button) => /Save Attendance/.test(button.textContent!))!;
const mark = async (name: string, status: string) => { await act(async () => { const box = pick(name); box.value = status; box.dispatchEvent(new Event("change", { bubbles: true })); }); };
const save = async () => { await act(async () => saveButton().click()); await settle(); };
const open = async () => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); await act(async () => root.render(<AttendancePage />)); await settle(); };

beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  db.rows = []; db.meetings = []; db.records = []; db.classSchool = "s1"; sent = []; push.mockClear();
  // The page talks to the real route.
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const request = new Request(new URL(url, "http://localhost"), init);
    if (init?.method !== "POST") return GET(request as any);
    sent.push(JSON.parse(String(init.body))); return POST(request as any);
  });
});
afterEach(() => { act(() => root?.unmount()); host?.remove(); vi.unstubAllGlobals(); });

describe("a half-filled register", () => {
  it("opens with nobody marked, and cannot be saved empty", async () => {
    await open();
    expect(pupils.map((id) => pick(id).selectedOptions[0].textContent)).toEqual(["Not marked", "Not marked", "Not marked"]);
    expect(saveButton().disabled).toBe(true);
  });
  it("saves only the pupils who were marked, and tells only the parent of the one marked absent", async () => {
    await open(); await mark("a", "PRESENT"); await mark("b", "ABSENT"); await save();
    expect(sent[0].records.map((row: Row) => [row.studentId, row.status])).toEqual([["a", "PRESENT"], ["b", "ABSENT"]]);
    expect(db.rows.map((row) => row.studentId)).toEqual(["a", "b"]);
    expect(push.mock.calls.map(([who]: any) => who)).toEqual(["parent-b"]);
    expect(host.textContent).toContain("Saved. Not marked yet: 1. Parents are not told about them.");
    expect(pick("c").value).toBe("");
  });
  it("does not tell a parent again when the rest is filled in later", async () => {
    await open(); await mark("b", "ABSENT"); await save(); await mark("c", "ABSENT"); await save();
    expect(push.mock.calls.map(([who]: any) => who)).toEqual(["parent-b", "parent-c"]);
    await mark("b", "PRESENT"); await save(); await mark("b", "ABSENT"); await save();
    expect(push.mock.calls.map(([who]: any) => who)).toEqual(["parent-b", "parent-c", "parent-b"]);
  });
  it("lets a mark be taken back before it is saved, not after", async () => {
    await open(); await mark("a", "ABSENT"); await mark("a", ""); expect(saveButton().disabled).toBe(true);
    await mark("a", "LATE"); await save();
    expect([...pick("a").options].map((option) => option.value)).not.toContain("");
  });
  it("names the day when the register is for another day", async () => {
    await POST(new Request("http://localhost/api/teacher/attendance", { method: "POST", body: JSON.stringify({ classId: "g7", date: "2026-12-07", records: [{ studentId: "a", status: "ABSENT" }] }) }) as any);
    expect((push.mock.calls as any)[0][1].body).toBe("Pupil a was marked absent on 7 December");
  });
});

describe("a class meeting", () => {
  const start = () => startMeeting(new Request("http://localhost/api/attendance", { method: "POST", body: JSON.stringify({ classId: "g7", startsAt: "2026-12-07T08:00:00Z", endsAt: "2026-12-07T08:45:00Z" }) }));
  it("starts with nobody marked", async () => {
    expect((await start()).status).toBe(201);
    expect([db.meetings.length, db.records]).toEqual([1, []]);
  });
  it("is made and read only for a class of the caller's school", async () => {
    db.classSchool = "s2";
    expect([(await start()).status, (await meetings(new Request("http://localhost/api/attendance?classId=g7"))).status, db.meetings.length]).toEqual([404, 404, 0]);
  });
});
