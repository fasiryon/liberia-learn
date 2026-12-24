import { beforeEach, describe, expect, it, vi } from "vitest";

// Ann teaches c-1. Ben teaches one subject there. Zoe teaches c-9 in another school.
const h = vi.hoisted(() => ({ user: {} as any, work: [] as any[], homework: [] as any[], assignments: [] as any[], audits: [] as any[], auditFails: false, order: [] as string[] }));
const classes: Record<string, any> = { "c-1": { schoolId: "s-1", teacherId: "ann" }, "c-9": { schoolId: "s-9", teacherId: "zoe" } };

vi.mock("@/lib/db", () => {
  const db: any = {
    scheduledWork: { findUnique: async ({ where }: any) => h.work.find((w) => w.id === where.id) ?? null },
    homework: {
      findFirst: async ({ where }: any) => { h.order.push("look"); return h.homework.find((x) => x.scheduledWorkId === where.scheduledWorkId) ?? null; },
      create: async ({ data }: any) => { const row = { id: `hw-${h.homework.length + 1}`, ...data }; h.homework.push(row); return row; },
    },
    assignment: { findFirst: async ({ where }: any) => h.assignments.find((x) => x.scheduledWorkId === where.scheduledWorkId) ?? null },
    class: { findUnique: async ({ where }: any) => classes[where.id] ?? null },
    teacherAssignment: { findMany: async () => (h.user.id === "ben" ? [{ subject: "MATH" }] : []) },
    $executeRaw: async () => { h.order.push("lock"); return 1; },
    $queryRaw: async (sql: any) => {
      if (String(sql.sql ?? sql.strings).includes('"Class"')) { const [id, schoolId] = sql.values; return classes[id]?.schoolId === schoolId ? [classes[id]] : []; }
      return h.user.id === "ben" ? [{ subject: "MATH" }] : [];
    },
    // Like the database: nothing stays when the transaction throws.
    $transaction: async (fn: any) => { const kept = [...h.homework]; try { return await fn(db); } catch (error) { h.homework = kept; throw error; } },
  };
  return { prisma: db };
});
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => { if (!roles.includes(h.user.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return h.user; } }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(), logAuditRequired: async (entry: any) => { if (h.auditFails) throw new Error("audit down"); h.audits.push(entry); } }));

import { GET, POST } from "@/app/api/teacher/schedule/[id]/homework/route";
import { assertNoLessonHomework } from "@/lib/homework/fromLesson";

const DAY = 86_400_000, day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const work = (over: any = {}, content: any = {}) => ({
  id: "sw-1", classId: "c-1", contentId: "lesson-1", scheduledDate: new Date(), bundleId: null, itemId: null, class: { schoolId: "s-1" },
  content: { title: "Halves", payload: { homework: [{ prompt: "Shade one half.", answer: "SECRET KEY" }, { prompt: " Write one half. ", answer: "1/2" }] }, moeAlignments: null, ...content }, ...over,
});
const params = (id = "sw-1") => ({ params: { id } });
const give = async (body: unknown = { dueOn: day(1) }, id?: string) => { const res = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params(id)); return { status: res.status, body: await res.json() }; };
const look = async (id?: string) => { const res = await GET(new Request("http://localhost/x"), params(id)); return { status: res.status, body: await res.json() }; };
beforeEach(() => { h.user = { id: "ann", role: "TEACHER", schoolId: "s-1" }; h.work = [work()]; h.homework = []; h.assignments = []; h.audits = []; h.auditFails = false; h.order = []; });

describe("homework from a taught lesson", () => {
  it("makes one homework from the lesson on the server, without the answers", async () => {
    const sent = { dueOn: day(1), title: "Mine", questions: [{ prompt: "Other" }], contentId: "lesson-2", classId: "c-9" };
    expect((await give(sent)).status).toBe(201);
    expect(h.homework).toEqual([expect.objectContaining({
      title: "Homework: Halves", classId: "c-1", scheduledWorkId: "sw-1", contentId: "lesson-1", generationMethod: "lesson", createdById: "ann",
      dueAt: new Date(`${day(1)}T23:59:59.000Z`),
      questions: [{ id: "q1", prompt: "Shade one half.", type: "FR", points: 5 }, { id: "q2", prompt: "Write one half.", type: "FR", points: 5 }],
    })]);
    expect(JSON.stringify(h.homework)).not.toContain("SECRET KEY");
    expect(h.audits).toEqual([expect.objectContaining({ action: "homework.created_from_lesson", resourceId: "hw-1", userId: "ann", schoolId: "s-1" })]);
  });
  it("gives the first one back when asked again, and looks only after taking the lock", async () => {
    await give(); h.order = [];
    const again = await give({ dueOn: day(5) });
    expect(again.status).toBe(200); expect(again.body).toMatchObject({ already: true, homework: { id: "hw-1" } });
    expect(h.homework).toHaveLength(1); expect(h.audits).toHaveLength(1);
    expect(h.order).toEqual(["lock", "look"]);
  });
  it("keeps nothing when the audit cannot be written", async () => {
    h.auditFails = true;
    expect((await give()).status).toBe(500); expect(h.homework).toEqual([]);
  });

  it.each<[string, any, number]>([
    ["a school administrator", { id: "adm", role: "ADMIN", schoolId: "s-1" }, 201],
    ["a co-teacher of one subject", { id: "ben", role: "TEACHER", schoolId: "s-1" }, 403],
    ["another teacher of the school", { id: "cy", role: "TEACHER", schoolId: "s-1" }, 403],
    ["a teacher of another school", { id: "zoe", role: "TEACHER", schoolId: "s-9" }, 404],
    ["a teacher without a school", { id: "ann", role: "TEACHER", schoolId: null }, 404],
    ["a student", { id: "stu", role: "STUDENT", schoolId: "s-1" }, 403],
  ])("%s gets the right answer from both addresses", async (_who, user, status) => {
    h.user = user;
    expect((await look()).status).toBe(status === 201 ? 200 : status);
    expect((await give()).status).toBe(status);
    expect(h.homework).toHaveLength(status === 201 ? 1 : 0);
  });

  it.each<[string, any]>([
    ["no homework", { payload: {} }], ["an empty list", { payload: { homework: [] } }], ["a block of old text", { payload: { homeworkSet: "1. Shade one half. Answer: ..." } }],
    ["a question without words", { payload: { homework: [{ prompt: "Good." }, { prompt: " " }] } }],
    ["a question with choices", { payload: { homework: [{ prompt: "Pick one.", options: ["a", "b"], answer: "a" }] } }],
    ["too many questions", { payload: { homework: Array.from({ length: 51 }, () => "Q") } }],
  ])("a lesson with %s is refused, never flattened or invented", async (_name, content) => {
    h.work = [work({}, content)];
    const res = await give();
    expect(res.status).toBe(422); expect(h.homework).toEqual([]);
    expect((await look()).body).toMatchObject({ questions: [], refusal: res.body.error });
  });
  it("plain written questions are accepted", async () => {
    h.work = [work({}, { payload: { homework: ["Shade one half."] } })];
    expect((await give()).status).toBe(201);
  });
  it("a Factory lesson is refused for now", async () => {
    h.work = [work({ bundleId: "b-1", itemId: "i-1" })];
    expect((await give()).status).toBe(422); expect(h.homework).toEqual([]);
  });
  it("a lesson that has not been taught yet is refused", async () => {
    h.work = [work({ scheduledDate: new Date(Date.now() + 2 * DAY) })];
    expect((await give({ dueOn: day(4) })).status).toBe(409); expect(h.homework).toEqual([]);
  });
  it.each([[{}], [{ dueOn: "" }], [{ dueOn: "2027-02-30" }], [{ dueOn: day(-1) }], [{ dueOn: day(400) }], [null]])("the due day %j is refused", async (body) => {
    expect((await give(body)).status).toBe(422); expect(h.homework).toEqual([]);
  });

  it("a lesson that already has an assignment gets no homework as well", async () => {
    h.assignments = [{ id: "a-1", scheduledWorkId: "sw-1" }];
    const res = await give();
    expect(res.status).toBe(409); expect(h.homework).toEqual([]);
    expect((await look()).body.refusal).toBe(res.body.error);
  });
  it("and an assignment is refused for a lesson that has homework", async () => {
    await give();
    await expect(assertNoLessonHomework("sw-1")).rejects.toMatchObject({ status: 409 });
    await expect(assertNoLessonHomework("sw-2")).resolves.toBeUndefined();
    await expect(assertNoLessonHomework(null)).resolves.toBeUndefined();
  });

  it("the preview shows the questions but never the answers", async () => {
    const res = await look();
    expect(res).toMatchObject({ status: 200, body: { homework: null, refusal: null, questions: ["Shade one half.", "Write one half."] } });
    expect(JSON.stringify(res.body)).not.toContain("SECRET KEY");
    expect(res.body.suggestedDueOn > day(0)).toBe(true);
    expect([0, 6]).not.toContain(new Date(res.body.suggestedDueOn).getUTCDay());
    await give();
    expect((await look()).body.homework).toMatchObject({ id: "hw-1" });
  });
});
