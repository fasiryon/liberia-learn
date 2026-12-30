import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ student: null as any, seats: [] as any[], board: vi.fn(), write: vi.fn() }));
const user = vi.hoisted(() => ({ id: "u", role: "STUDENT", schoolId: "demo-world-school-a" }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => user, requireUser: async () => user, getOptionalUser: async () => user }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`to ${to}`); } }));
vi.mock("@/lib/gamification/leaderboardService", () => ({ buildWeeklyLeaderboard: db.board }));
/** Answers like the database: a class that the question does not let through is not returned. */
const passes = (where: any) => db.seats.filter((seat) => (where.classId === undefined || seat.classId === where.classId) && (where.Class.schoolId === undefined || seat.Class.schoolId === where.Class.schoolId) && (where.Class.gradeLevel === undefined || seat.Class.gradeLevel === where.Class.gradeLevel)).map((seat) => ({ ...seat, Student: db.student }));
vi.mock("@/lib/db", () => ({ prisma: {
  student: { findUnique: async () => db.student, findFirst: async () => db.student }, discussionLastRead: { findMany: async () => [] }, discussionPost: { create: db.write },
  discussionThread: { findMany: async () => [], create: db.write, findUnique: async ({ where }: any) => ({ id: where.id, classId: where.id, locked: false, class: { gradeLevel: 9 } }) }, weeklyLeaderboard: { findUnique: async () => null },
  enrollment: { findFirst: async ({ where }: any) => passes(where)[0] ?? null, findMany: async ({ where }: any) => passes(where), findUnique: async ({ where }: any) => db.seats.find((seat) => seat.classId === where.studentId_classId.classId) ?? null },
} }));
import { GET } from "@/app/api/student/leaderboard/[classId]/route";
import LeaderboardIndex from "@/app/student/leaderboard/page";
import { GET as threads, POST as newThread } from "@/app/api/discussion/threads/route";
import { POST as newPost } from "@/app/api/discussion/posts/route";
import { GET as myTeachers } from "@/app/api/student/my-teachers/route";
import Discussions from "@/app/student/discussion/page";

const seat = (classId: string, gradeLevel: number | null, schoolId = user.schoolId) => ({ classId, Class: { id: classId, name: `Class ${classId}`, subject: "MATH", schoolId, gradeLevel, discussionThreads: [], Teacher: { id: `t-${classId}`, name: `Teacher ${classId}`, schoolId } } });
const send = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as any;
const read = (classId: string) => threads(new Request(`http://x?classId=${classId}`) as any);
const board = (classId: string) => GET(new Request("http://x"), { params: { classId } });
beforeEach(() => {
  vi.clearAllMocks(); user.schoolId = "demo-world-school-a"; db.student = { id: "s", currentGrade: 4 };
  db.seats = [seat("nine", 9), seat("club", null), seat("four", 4)]; db.board.mockResolvedValue({ entries: [] });
});
describe("the leaderboard keeps to the pupil's own grade in the showcase", () => {
  it("opens the class of the pupil's grade, not the first class in the list", async () => {
    await expect(LeaderboardIndex()).rejects.toThrow("to /student/leaderboard/four");
  });
  it("shows no class when none has the pupil's grade", async () => {
    db.seats = [seat("nine", 9), seat("club", null)];
    expect(JSON.stringify(await LeaderboardIndex())).toContain("not in a class yet");
  });
  it.each(["nine", "club"])("a direct link to %s is refused like a class the pupil is not in, and nothing is built", async (classId) => {
    const refused = await board(classId), stranger = await board("somewhere");
    expect([refused.status, await refused.json()]).toEqual([stranger.status, await stranger.json()]);
    expect(refused.status).toBe(403); expect(db.board).not.toHaveBeenCalled();
  });
  it("answers for the pupil's own class", async () => { expect((await board("four")).status).toBe(200); });
  it("changes nothing in an ordinary school", async () => {
    user.schoolId = "school-1"; db.seats = [seat("nine", 9, "school-1")];
    await expect(LeaderboardIndex()).rejects.toThrow("to /student/leaderboard/nine");
    expect((await board("nine")).status).toBe(200);
  });
});
describe("the teacher list and class talk keep to it too", () => {
  it("names only the teachers and classes of the pupil's grade", async () => {
    expect((await (await myTeachers()).json()).map((t: any) => t.teacherId)).toEqual(["t-four"]);
    const page = renderToStaticMarkup(await Discussions()); expect(page).toContain("Class four"); expect(page).not.toMatch(/Class (nine|club)/);
  });
  it("closes class talk of another grade: reading, starting and answering", async () => {
    expect((await read("four")).status).toBe(200);
    expect([(await read("nine")).status, (await newThread(send({ classId: "nine", title: "a", body: "b" }))).status, (await newPost(send({ threadId: "nine", body: "b" }))).status]).toEqual([403, 403, 403]);
    expect(db.write).not.toHaveBeenCalled();
  });
  it("closes class talk of a school the pupil has left, in every school", async () => {
    user.schoolId = "school-2"; db.seats = [seat("old", 4, "school-1"), seat("now", 4, "school-2")];
    expect([(await read("old")).status, (await read("now")).status]).toEqual([403, 200]);
    expect(renderToStaticMarkup(await Discussions())).not.toContain("Class old");
  });
});
